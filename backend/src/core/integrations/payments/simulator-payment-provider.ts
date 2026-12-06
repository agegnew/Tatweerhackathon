import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  CreatePaymentRequest,
  CreatePaymentResult,
  CreateRefundRequest,
  CreateRefundResult,
  PaymentProvider,
  PaymentProviderUnavailableError,
  ProviderMethod,
  ProviderOutcome,
  ProviderPaymentStatus,
  ProviderRefundStatus,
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
const REFUND_EVENT_OUTCOME: Record<string, ProviderOutcome> = {
  'refund.succeeded': 'SUCCEEDED',
  'refund.failed': 'FAILED',
  'refund.cancelled': 'CANCELLED',
  'refund.pending': 'PENDING',
};
const REFUND_OUTCOME_EVENT: Record<ProviderOutcome, string> = {
  SUCCEEDED: 'refund.succeeded',
  FAILED: 'refund.failed',
  CANCELLED: 'refund.cancelled',
  PENDING: 'refund.pending',
};

/** Signature header value for a raw simulator webhook body (shared by the simulator, tests and the demo driver). */
export function signSimulatorWebhook(secret: string, rawBody: string | Buffer, timestampSeconds = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac('sha256', secret).update(`${timestampSeconds}.`).update(rawBody).digest('hex');
  return `t=${timestampSeconds},v1=${mac}`;
}

export interface SimulatorWebhookSpec {
  /** Payment reference, or the refund reference when `refund` is given. */
  providerReference: string;
  outcome: ProviderOutcome;
  attemptId?: string | null;
  amountMinor: number;
  currency?: string;
  merchantAccount: string;
  /** Provider event identity; a redelivery reuses it. Defaults to a fresh id. */
  eventId?: string;
  timestampSeconds?: number;
  /** Builds a refund lifecycle event (`refund.*`) of the original payment instead of a payment event. */
  refund?: { paymentReference: string; refundId?: string | null };
}

/** Builds a signed simulator webhook: exact raw body bytes plus headers, ready to POST to /v1/webhooks/payments/simulator. */
export function buildSimulatorWebhook(secret: string, spec: SimulatorWebhookSpec): { rawBody: string; headers: Record<string, string> } {
  const ts = spec.timestampSeconds ?? Math.floor(Date.now() / 1000);
  const data: Record<string, unknown> = spec.refund
    ? {
        object: 'refund',
        reference: spec.providerReference,
        paymentReference: spec.refund.paymentReference,
        refundId: spec.refund.refundId ?? null,
        amountMinor: spec.amountMinor,
        currency: spec.currency ?? 'AED',
        merchantAccount: spec.merchantAccount,
      }
    : {
        reference: spec.providerReference,
        attemptId: spec.attemptId ?? null,
        amountMinor: spec.amountMinor,
        currency: spec.currency ?? 'AED',
        merchantAccount: spec.merchantAccount,
      };
  const rawBody = JSON.stringify({
    id: spec.eventId ?? `evt_sim_${randomUUID()}`,
    type: (spec.refund ? REFUND_OUTCOME_EVENT : OUTCOME_EVENT)[spec.outcome],
    created: ts,
    data,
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

interface SimulatedRefund {
  refundId: string;
  paymentReference: string;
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
 *
 * Refunds (BE-020): the refund reference is derived from the refund idempotency key (a retry returns the same
 * simulated refund). A refund of a known payment that is not captured, targets another destination/currency or would
 * exceed the captured amount (counting non-failed refunds) is refused (FAILED); otherwise it stays PENDING until a
 * test/demo driver settles it. A refund of a payment unknown to this process (restart) is accepted as PENDING.
 */
export class SimulatorPaymentProvider extends PaymentProvider {
  readonly name = SIMULATOR_PROVIDER;
  readonly isSimulated = true;
  readonly supportedMethods: readonly ProviderMethod[] = ['PROVIDER_CARD'];
  private readonly ledger = new Map<string, SimulatedPayment>();
  private readonly refunds = new Map<string, SimulatedRefund>();
  private refundOutage = false;
  private paymentOutage = false;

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
    if (this.paymentOutage) throw new PaymentProviderUnavailableError('Simulated provider outage');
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

  refundReferenceFor(idempotencyKey: string): string {
    return `sim_ref_${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)}`;
  }

  async createRefund(request: CreateRefundRequest): Promise<CreateRefundResult> {
    if (this.refundOutage) throw new PaymentProviderUnavailableError('Simulated provider outage');
    const refundReference = this.refundReferenceFor(request.idempotencyKey);
    const existing = this.refunds.get(refundReference);
    if (existing) return { refundReference, outcome: existing.outcome };
    let outcome: ProviderOutcome = 'PENDING';
    const payment = this.ledger.get(request.paymentReference);
    if (payment) {
      let returned = 0;
      for (const r of this.refunds.values()) {
        if (r.paymentReference === request.paymentReference && r.outcome !== 'FAILED' && r.outcome !== 'CANCELLED') returned += r.amountMinor;
      }
      const refused =
        payment.outcome !== 'SUCCEEDED' ||
        payment.currency !== request.currency ||
        payment.merchantAccount !== request.merchantAccount ||
        request.amountMinor <= 0 ||
        returned + request.amountMinor > payment.amountMinor;
      if (refused) outcome = 'FAILED';
    }
    this.refunds.set(refundReference, {
      refundId: request.refundId,
      paymentReference: request.paymentReference,
      amountMinor: request.amountMinor,
      currency: request.currency,
      merchantAccount: request.merchantAccount,
      outcome,
    });
    return { refundReference, outcome };
  }

  async inspectRefund(refundReference: string): Promise<ProviderRefundStatus> {
    const r = this.refunds.get(refundReference);
    if (!r) return { refundReference, outcome: 'PENDING' };
    return { refundReference, outcome: r.outcome, amountMinor: r.amountMinor, currency: r.currency, paymentReference: r.paymentReference };
  }

  /** Test/demo driver: record the simulated provider truth of a refund (what `inspectRefund` reports). */
  settleRefund(refundReference: string, outcome: ProviderOutcome): void {
    const r = this.refunds.get(refundReference);
    if (r) r.outcome = outcome;
  }

  /** Test driver: while on, `createRefund` fails as if the provider could not be reached. */
  /** Test/demo driver: createPayment fails as if the provider were unreachable (no payment is created). */
  simulatePaymentOutage(on: boolean): void {
    this.paymentOutage = on;
  }

  simulateRefundOutage(on: boolean): void {
    this.refundOutage = on;
  }

  /** Test/demo driver: a signed refund webhook for a known simulated refund (amount/account default to the recorded ones). */
  refundWebhookFor(refundReference: string, outcome: ProviderOutcome, overrides: Partial<SimulatorWebhookSpec> = {}) {
    const r = this.refunds.get(refundReference);
    return buildSimulatorWebhook(this.webhookSecret, {
      providerReference: refundReference,
      outcome,
      amountMinor: r?.amountMinor ?? 0,
      merchantAccount: r?.merchantAccount ?? '',
      refund: { paymentReference: r?.paymentReference ?? '', refundId: r?.refundId ?? null },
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
    const isRefund = typeof b?.type === 'string' && Object.prototype.hasOwnProperty.call(REFUND_EVENT_OUTCOME, b.type);
    const outcome = typeof b?.type === 'string' ? (isRefund ? REFUND_EVENT_OUTCOME[b.type] : EVENT_OUTCOME[b.type]) : undefined;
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
      typeof d.merchantAccount !== 'string' ||
      (isRefund && (typeof d.paymentReference !== 'string' || d.paymentReference.length > 200))
    ) {
      throw new WebhookVerificationError('MALFORMED');
    }
    const occurredAt = typeof b.created === 'number' ? new Date(b.created * 1000) : now;
    if (isRefund) {
      const refundId = typeof d.refundId === 'string' && /^[0-9a-f-]{36}$/i.test(d.refundId) ? d.refundId : null;
      if (outcome !== 'PENDING') {
        const r = this.refunds.get(d.reference);
        if (r && r.outcome === 'PENDING') r.outcome = outcome;
      }
      return {
        eventId: b.id,
        eventType: b.type as string,
        outcome,
        providerReference: d.reference,
        attemptId: null,
        amountMinor: d.amountMinor,
        currency: d.currency,
        merchantAccount: d.merchantAccount,
        occurredAt,
        refund: { paymentReference: d.paymentReference as string, refundId },
      };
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
      occurredAt,
    };
  }
}
