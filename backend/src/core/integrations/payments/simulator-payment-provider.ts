import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  CreatePaymentRequest,
  CreatePaymentResult,
  PaymentProvider,
  ProviderMethod,
  ProviderOutcome,
  ProviderPaymentStatus,
  VerifiedProviderEvent,
  WebhookVerificationError,
} from './payment-provider';

export const SIMULATOR_PROVIDER = 'simulator';
/** Header carrying `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`. */
export const SIMULATOR_SIGNATURE_HEADER = 'x-liwa-simulator-signature';
/** Accepted clock skew / replay window for simulator webhooks. */
export const SIMULATOR_TOLERANCE_SECONDS = 300;

const EVENT_OUTCOME: Record<string, ProviderOutcome> = {
  'payment.succeeded': 'SUCCEEDED',
  'payment.failed': 'FAILED',
  'payment.cancelled': 'CANCELLED',
  'payment.pending': 'PENDING',
};
const OUTCOME_EVENT: Record<ProviderOutcome, string> = {
  SUCCEEDED: 'payment.succeeded',
  FAILED: 'payment.failed',
  CANCELLED: 'payment.cancelled',
  PENDING: 'payment.pending',
};

/** Signature header value for a raw simulator webhook body (shared by the simulator, tests and the demo driver). */
export function signSimulatorWebhook(secret: string, rawBody: string | Buffer, timestampSeconds = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac('sha256', secret).update(`${timestampSeconds}.`).update(rawBody).digest('hex');
  return `t=${timestampSeconds},v1=${mac}`;
}

export interface SimulatorWebhookSpec {
  providerReference: string;
  outcome: ProviderOutcome;
  attemptId?: string | null;
  amountMinor: number;
  currency?: string;
  merchantAccount: string;
  /** Provider event identity; a redelivery reuses it. Defaults to a fresh id. */
  eventId?: string;
  timestampSeconds?: number;
}

/** Builds a signed simulator webhook: exact raw body bytes plus headers, ready to POST to /v1/webhooks/payments/simulator. */
export function buildSimulatorWebhook(secret: string, spec: SimulatorWebhookSpec): { rawBody: string; headers: Record<string, string> } {
  const ts = spec.timestampSeconds ?? Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify({
    id: spec.eventId ?? `evt_sim_${randomUUID()}`,
    type: OUTCOME_EVENT[spec.outcome],
    created: ts,
    data: {
      reference: spec.providerReference,
      attemptId: spec.attemptId ?? null,
      amountMinor: spec.amountMinor,
      currency: spec.currency ?? 'AED',
      merchantAccount: spec.merchantAccount,
    },
  });
  return {
    rawBody,
    headers: { 'content-type': 'application/json', [SIMULATOR_SIGNATURE_HEADER]: signSimulatorWebhook(secret, rawBody, ts) },
  };
}

interface SimulatedPayment {
  attemptId: string;
  amountMinor: number;
  currency: string;
  merchantAccount: string;
  outcome: ProviderOutcome;
}

/**
 * Deterministic payment simulator (D-IMPL-06, D-003 safe demo assumption). Selected by PAYMENT_PROVIDER=simulator;
 * production configuration refuses it. The provider reference is derived from the attempt's idempotency key, so a
 * retried create returns the same simulated payment. Outcomes are driven explicitly (tests sign webhooks with the
 * shared secret; the demo driver is gated by DEMO_FEATURES_ENABLED) — nothing succeeds on its own. The in-memory
 * ledger only answers `inspectPayment`; after a restart unknown references honestly report PENDING.
 */
export class SimulatorPaymentProvider extends PaymentProvider {
  readonly name = SIMULATOR_PROVIDER;
  readonly isSimulated = true;
  readonly supportedMethods: readonly ProviderMethod[] = ['PROVIDER_CARD'];
  private readonly ledger = new Map<string, SimulatedPayment>();

  constructor(
    private readonly webhookSecret: string,
    private readonly appBaseUrl: string,
  ) {
    super();
  }

  merchantAccountFor(businessId: string): string {
    return `sim_acct_${businessId}`;
  }

  referenceFor(idempotencyKey: string): string {
    return `sim_pay_${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}`;
  }

  async createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
    if (!this.supportedMethods.includes(request.method)) throw new Error(`Simulator does not support ${request.method}`);
    const providerReference = this.referenceFor(request.idempotencyKey);
    if (!this.ledger.has(providerReference)) {
      this.ledger.set(providerReference, {
        attemptId: request.attemptId,
        amountMinor: request.amountMinor,
        currency: request.currency,
        merchantAccount: request.merchantAccount,
        outcome: 'PENDING',
      });
    }
    return {
      providerReference,
      hostedPaymentUrl: this.hostedPaymentUrlFor(providerReference),
      outcome: this.ledger.get(providerReference)!.outcome,
    };
  }

  override hostedPaymentUrlFor(providerReference: string): string {
    return `${this.appBaseUrl.replace(/\/+$/, '')}/payment-simulator/${encodeURIComponent(providerReference)}`;
  }

  async inspectPayment(providerReference: string): Promise<ProviderPaymentStatus> {
    const p = this.ledger.get(providerReference);
    if (!p) return { providerReference, outcome: 'PENDING' };
    return { providerReference, outcome: p.outcome, amountMinor: p.amountMinor, currency: p.currency, merchantAccount: p.merchantAccount };
  }

  /** Test/demo driver: record the simulated provider truth (what `inspectPayment` reports). */
  settle(providerReference: string, outcome: ProviderOutcome): void {
    const p = this.ledger.get(providerReference);
    if (p) p.outcome = outcome;
  }

  /** Test/demo driver: a signed webhook for a known simulated payment (amount/account default to the recorded ones). */
  webhookFor(providerReference: string, outcome: ProviderOutcome, overrides: Partial<SimulatorWebhookSpec> = {}) {
    const p = this.ledger.get(providerReference);
    return buildSimulatorWebhook(this.webhookSecret, {
      providerReference,
      outcome,
      attemptId: p?.attemptId ?? null,
      amountMinor: p?.amountMinor ?? 0,
      merchantAccount: p?.merchantAccount ?? '',
      ...overrides,
    });
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>, now = new Date()): VerifiedProviderEvent {
    const raw = headers[SIMULATOR_SIGNATURE_HEADER];
    const header = Array.isArray(raw) ? raw[0] : raw;
    if (!header || header.length > 300) throw new WebhookVerificationError('MISSING_SIGNATURE');
    const parts = Object.fromEntries(
      header.split(',').map((kv) => {
        const i = kv.indexOf('=');
        return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
      }),
    );
    const ts = Number(parts.t);
    if (!Number.isInteger(ts) || !/^[0-9a-f]{64}$/.test(parts.v1 ?? '')) throw new WebhookVerificationError('MISSING_SIGNATURE');
    const expected = createHmac('sha256', this.webhookSecret).update(`${ts}.`).update(rawBody).digest();
    const given = Buffer.from(parts.v1, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new WebhookVerificationError('BAD_SIGNATURE');
    if (Math.abs(now.getTime() / 1000 - ts) > SIMULATOR_TOLERANCE_SECONDS) throw new WebhookVerificationError('STALE_TIMESTAMP');

    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new WebhookVerificationError('MALFORMED');
    }
    const b = body as { id?: unknown; type?: unknown; created?: unknown; data?: Record<string, unknown> };
    const d = b?.data;
    const outcome = typeof b?.type === 'string' ? EVENT_OUTCOME[b.type] : undefined;
    if (
      typeof b?.id !== 'string' ||
      b.id.length < 1 ||
      b.id.length > 200 ||
      !outcome ||
      !d ||
      typeof d.reference !== 'string' ||
      d.reference.length > 200 ||
      typeof d.amountMinor !== 'number' ||
      !Number.isSafeInteger(d.amountMinor) ||
      d.amountMinor < 0 ||
      typeof d.currency !== 'string' ||
      typeof d.merchantAccount !== 'string'
    ) {
      throw new WebhookVerificationError('MALFORMED');
    }
    const attemptId = typeof d.attemptId === 'string' && /^[0-9a-f-]{36}$/i.test(d.attemptId) ? d.attemptId : null;
    if (outcome !== 'PENDING') {
      const p = this.ledger.get(d.reference);
      if (p && p.outcome === 'PENDING') p.outcome = outcome;
    }
    return {
      eventId: b.id,
      eventType: b.type as string,
      outcome,
      providerReference: d.reference,
      attemptId,
      amountMinor: d.amountMinor,
      currency: d.currency,
      merchantAccount: d.merchantAccount,
      occurredAt: typeof b.created === 'number' ? new Date(b.created * 1000) : now,
    };
  }
}
