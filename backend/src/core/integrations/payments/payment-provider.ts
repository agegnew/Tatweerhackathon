/**
 * PaymentProvider port (09-SYSTEM-ARCHITECTURE §5, 06-AIRPAY §4-5). Provider-neutral: the payments feature
 * persists a local attempt with a stable idempotency key BEFORE calling `createPayment`, never holds a database
 * transaction across a provider call, and only accepts success from a verified webhook (`verifyWebhook`) or an
 * authenticated status inspection (`inspectPayment`). Unknown outcomes are reported as PENDING, never as a
 * fabricated failure or success. Live providers remain OPEN-LIVE (D-003); configuration refuses live mode.
 */

/** Electronic methods a provider may support. Cash/external terminal are merchant-confirmed, not provider methods. */
export type ProviderMethod = 'PROVIDER_CARD' | 'APPLE_PAY' | 'GOOGLE_PAY';

export type ProviderOutcome = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';

export interface CreatePaymentRequest {
  /** Local payment attempt id (echoed back by the provider as metadata). */
  attemptId: string;
  /** Stable key: a retry with the same key must return the same provider payment, never a second charge. */
  idempotencyKey: string;
  amountMinor: number;
  currency: 'AED';
  method: ProviderMethod;
  /** Provider-side destination account of the merchant (checked again on every webhook). */
  merchantAccount: string;
  /** Optional same-origin path the hosted page returns to. A return is never proof of payment. */
  returnPath?: string;
}

export interface CreatePaymentResult {
  providerReference: string;
  hostedPaymentUrl: string;
  outcome: ProviderOutcome;
}

export interface ProviderPaymentStatus {
  providerReference: string;
  outcome: ProviderOutcome;
  amountMinor?: number;
  currency?: string;
  merchantAccount?: string;
}

/** A provider callback whose signature, timestamp and structure have been verified. */
export interface VerifiedProviderEvent {
  eventId: string;
  eventType: string;
  outcome: ProviderOutcome;
  providerReference: string;
  /** Local attempt id echoed by the provider, when the provider supports metadata. */
  attemptId: string | null;
  amountMinor: number;
  currency: string;
  merchantAccount: string;
  occurredAt: Date;
}

/** Signature/timestamp/structure failure. The event never enters the trusted provider_events table. */
export class WebhookVerificationError extends Error {
  constructor(readonly reason: 'MISSING_SIGNATURE' | 'BAD_SIGNATURE' | 'STALE_TIMESTAMP' | 'MALFORMED') {
    super(`Webhook rejected: ${reason}`);
    this.name = 'WebhookVerificationError';
  }
}

/** The provider could not be reached or refused the request; the attempt identity is kept for a safe retry. */
export class PaymentProviderUnavailableError extends Error {
  constructor(message = 'Payment provider unavailable') {
    super(message);
    this.name = 'PaymentProviderUnavailableError';
  }
}

export abstract class PaymentProvider {
  /** Stable provider name stored in payment_attempts.provider / provider_events.provider and used in the webhook path. */
  abstract readonly name: string;
  /** True for the deterministic simulator / sandboxes: records carry is_simulated=true and are never revenue. */
  abstract readonly isSimulated: boolean;
  /** Methods that can actually be used with this provider (do not display unusable methods). */
  abstract readonly supportedMethods: readonly ProviderMethod[];

  /** Provider destination account for a merchant. Webhooks reporting another destination are quarantined. */
  abstract merchantAccountFor(businessId: string): string;
  abstract createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult>;
  /** Authenticated status lookup used by reconciliation; unknown references report PENDING. */
  abstract inspectPayment(providerReference: string): Promise<ProviderPaymentStatus>;
  /** Verifies the raw body bytes and headers exactly as received. Throws WebhookVerificationError. */
  abstract verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>, now?: Date): VerifiedProviderEvent;
  /** Hosted payment page for an existing provider payment when it can be re-derived without a network call. */
  hostedPaymentUrlFor(_providerReference: string): string | null {
    return null;
  }
}

/** PAYMENT_PROVIDER=disabled: electronic payments are unavailable; cash/terminal recording still works. */
export class DisabledPaymentProvider extends PaymentProvider {
  readonly name = 'disabled';
  readonly isSimulated = false;
  readonly supportedMethods: readonly ProviderMethod[] = [];

  merchantAccountFor(): string {
    return 'none';
  }
  async createPayment(): Promise<CreatePaymentResult> {
    throw new PaymentProviderUnavailableError('No payment provider is configured');
  }
  async inspectPayment(providerReference: string): Promise<ProviderPaymentStatus> {
    return { providerReference, outcome: 'PENDING' };
  }
  verifyWebhook(): VerifiedProviderEvent {
    throw new WebhookVerificationError('MISSING_SIGNATURE');
  }
}
