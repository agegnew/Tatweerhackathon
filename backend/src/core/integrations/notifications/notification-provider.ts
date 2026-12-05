import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

export type ExternalChannel = 'EMAIL' | 'SMS' | 'PUSH';

/** One outbound message for one recipient (09-SYSTEM-ARCHITECTURE §5, NotificationProvider). */
export interface OutboundMessage {
  /** Stable delivery identity. Providers must treat a repeat as the same message (idempotency key). */
  deliveryId: string;
  kind: 'TRANSACTIONAL' | 'MARKETING';
  channel: ExternalChannel;
  /** Normalized destination (email address, E.164 phone, push token). Never logged in clear. */
  destination: string;
  /** Opaque recipient reference for provider metadata/tracing (user id); never used for addressing. */
  recipientRef: string;
  /** Who is speaking: the merchant or community region that holds the recipient's consent. */
  sender: { type: 'BUSINESS' | 'REGION' | 'PLATFORM'; id: string | null; name: string };
  /** Why the recipient receives it, e.g. MERCHANT_MARKETING, REGION_MARKETING, ORDER_UPDATE. */
  purpose: string;
  subject: string;
  body: string;
  /** Required for MARKETING: one-click opt-out page carrying a signed token. */
  unsubscribeUrl?: string;
}

export interface SendResult {
  providerReference: string;
}

/** Normalized bounce/complaint/unsubscribe feedback ingested from a provider callback. */
export interface ProviderFeedback {
  kind: 'BOUNCE' | 'COMPLAINT' | 'UNSUBSCRIBE';
  /** Reference returned by `send` for the affected delivery. */
  providerReference: string;
  detail?: string;
}

/** Provider failure. `retryable=false` (invalid destination, rejected content) fails the delivery immediately. */
export class ProviderSendError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
    readonly code = 'PROVIDER_ERROR',
  ) {
    super(message);
    this.name = 'ProviderSendError';
  }
}

/**
 * NotificationProvider port: send a transactional/consented message; ingest bounce/unsubscribe feedback.
 * Consent, suppression and dedupe decisions are made by the notifications feature BEFORE calling `send`;
 * adapters only transport. Live adapters remain OPEN-LIVE (D-009).
 */
export abstract class NotificationProvider {
  abstract readonly name: string;
  /** True only for adapters that can reach real people. Demo/CI configurations never use one. */
  abstract readonly deliversExternally: boolean;
  abstract send(message: OutboundMessage): Promise<SendResult>;
  /** Authenticates and parses a provider callback body. Throws on an unauthenticated or malformed payload. */
  abstract parseFeedback(rawBody: string, headers: Record<string, string | undefined>): ProviderFeedback[];
}

export interface RecordedDelivery {
  deliveryId: string;
  providerReference: string;
  kind: OutboundMessage['kind'];
  channel: ExternalChannel;
  recipientRef: string;
  destinationMasked: string;
  sender: OutboundMessage['sender'];
  purpose: string;
  subject: string;
  body: string;
  unsubscribeUrl?: string;
  attempts: number;
  recordedAt: Date;
}

function mask(destination: string): string {
  if (destination.includes('@')) {
    const [local, domain] = destination.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
  }
  return destination.length > 4 ? `${destination.slice(0, 4)}***${destination.slice(-2)}` : '***';
}

/**
 * Development/CI adapter: records deliveries in memory (bounded) and logs a fingerprint. It never contacts
 * an SMS/email/push service, so demo and CI runs cannot reach real, unapproved recipients. Tests may inject
 * transient or permanent failures to exercise bounded retries.
 */
export class DevRecordingNotificationProvider extends NotificationProvider {
  readonly name = 'dev-recording';
  readonly deliversExternally = false;
  private readonly logger = new Logger('DevNotificationProvider');
  private readonly byId = new Map<string, RecordedDelivery>();
  private readonly failures: Array<{ retryable: boolean; message: string }> = [];
  /** Total `send` calls, including failed and repeated ones. */
  calls = 0;

  async send(message: OutboundMessage): Promise<SendResult> {
    this.calls += 1;
    const failure = this.failures.shift();
    if (failure) throw new ProviderSendError(failure.message, failure.retryable, failure.retryable ? 'PROVIDER_TIMEOUT' : 'PROVIDER_REJECTED');
    const existing = this.byId.get(message.deliveryId);
    if (existing) {
      // Idempotent by delivery identity: a retry after an unrecorded success is the same message.
      existing.attempts += 1;
      return { providerReference: existing.providerReference };
    }
    const providerReference = `dev-${createHash('sha256').update(message.deliveryId).digest('hex').slice(0, 20)}`;
    this.byId.set(message.deliveryId, {
      deliveryId: message.deliveryId,
      providerReference,
      kind: message.kind,
      channel: message.channel,
      recipientRef: message.recipientRef,
      destinationMasked: mask(message.destination),
      sender: message.sender,
      purpose: message.purpose,
      subject: message.subject,
      body: message.body,
      unsubscribeUrl: message.unsubscribeUrl,
      attempts: 1,
      recordedAt: new Date(),
    });
    if (this.byId.size > 1000) this.byId.delete(this.byId.keys().next().value as string);
    this.logger.debug(`recorded ${message.kind} ${message.channel} delivery ${message.deliveryId} (no external send)`);
    return { providerReference };
  }

  /** Accepts `{"feedback":[{kind, providerReference, detail?}]}`; development only, no signature. */
  parseFeedback(rawBody: string): ProviderFeedback[] {
    const parsed = JSON.parse(rawBody) as { feedback?: unknown };
    if (!parsed || !Array.isArray(parsed.feedback)) throw new Error('Malformed provider feedback');
    return parsed.feedback.map((f) => {
      const item = f as Partial<ProviderFeedback>;
      if (!item || !['BOUNCE', 'COMPLAINT', 'UNSUBSCRIBE'].includes(item.kind as string) || typeof item.providerReference !== 'string') {
        throw new Error('Malformed provider feedback item');
      }
      return { kind: item.kind!, providerReference: item.providerReference, detail: typeof item.detail === 'string' ? item.detail.slice(0, 200) : undefined };
    });
  }

  /** Test hook: the next `count` sends fail (transiently unless `retryable=false`). */
  failNext(count = 1, opts: { retryable?: boolean; message?: string } = {}): void {
    for (let i = 0; i < count; i++) this.failures.push({ retryable: opts.retryable ?? true, message: opts.message ?? 'simulated provider failure' });
  }

  deliveries(): RecordedDelivery[] {
    return [...this.byId.values()];
  }

  reset(): void {
    this.byId.clear();
    this.failures.length = 0;
    this.calls = 0;
  }
}

/** Used where no approved live provider exists (production/staging until D-009): fails closed, sends nothing. */
export class DisabledNotificationProvider extends NotificationProvider {
  readonly name = 'disabled';
  readonly deliversExternally = false;
  async send(): Promise<SendResult> {
    throw new ProviderSendError('No notification delivery provider is configured', false, 'PROVIDER_NOT_CONFIGURED');
  }
  parseFeedback(): ProviderFeedback[] {
    throw new Error('No notification delivery provider is configured');
  }
}
