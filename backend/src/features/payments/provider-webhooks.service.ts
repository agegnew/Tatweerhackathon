import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { PaymentProvider, VerifiedProviderEvent, WebhookVerificationError } from '../../core/integrations/payments/payment-provider';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { checkoutPayeeKey } from '../airpay/checkout.types';
import { isUuid } from '../memberships/access.service';
import { ProviderRefundEvents } from './provider-refund-events';
import { ReconciliationService } from './reconciliation.service';
import { SaleFinalizationService } from './sale-finalization.service';

/** A verified success that matches no local attempt yet: redelivery requested (provider_events.status RETRY). */
class UnmatchedProviderEventError extends Error {
  constructor() {
    super('verified provider success does not match a local attempt yet');
  }
}

export interface WebhookAck {
  accepted: true;
  reference?: string;
}

/**
 * Provider webhook ingestion (BE-012, 06-AIRPAY §5, 14-SECURITY). Owns `provider_events`.
 *
 * Order of checks: provider path → signature over the exact raw bytes + timestamp tolerance (adapter) → event-id
 * dedupe (UNIQUE(provider,event_id), payload stored encrypted with its hash) → known attempt → amount, currency,
 * provider reference and merchant destination match → apply. Duplicate and out-of-order events are idempotent:
 * success is applied once through the finalization commit, failure after success is ignored, success after failure
 * or expiry is recorded and routed to reconciliation. Mismatching events are quarantined and acknowledged (so the
 * provider stops retrying) without changing money state. A success matching no attempt yet is answered 503 (RETRY)
 * while recent, then quarantined as unmatched evidence. Raw payloads and signatures are never logged.
 * Verified refund events (`event.refund`) pass the same signature/dedupe gate and are handed to the refunds feature
 * through ProviderRefundEvents (BE-020).
 */
@Injectable()
export class ProviderWebhooksService {
  private readonly logger = new Logger('PaymentWebhooks');

  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly provider: PaymentProvider,
    private readonly finalization: SaleFinalizationService,
    private readonly reconciliation: ReconciliationService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
    private readonly refundEvents: ProviderRefundEvents,
    private readonly config: AppConfig,
  ) {}

  async ingest(providerName: string, rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, ip?: string): Promise<WebhookAck> {
    if (providerName !== this.provider.name || this.provider.name === 'disabled') throw Errors.notFound('Unknown payment provider');
    this.limiter.consume('payment-webhook', ip ?? 'unknown', 600, 60);
    let event: VerifiedProviderEvent;
    try {
      if (!rawBody?.length) throw new WebhookVerificationError('MALFORMED');
      event = this.provider.verifyWebhook(rawBody, headers);
    } catch (err) {
      if (!(err instanceof WebhookVerificationError)) throw err;
      await this.db.detached(() =>
        this.audit.record({ action: 'payment.webhook_rejected', resourceType: 'provider_event', detail: { provider: providerName, reason: err.reason } }),
      );
      throw Errors.badRequest('INVALID_SIGNATURE', 'Webhook authentication failed');
    }

    try {
      return await this.db.transaction(() => this.process(event, rawBody!));
    } catch (err) {
      if (err instanceof DomainError && err.status < 500) throw err;
      if (err instanceof UnmatchedProviderEventError) this.logger.warn(`webhook ${providerName}: ${err.message}; redelivery requested`);
      else this.logger.error(`webhook ${providerName} event processing failed: ${(err as Error).message}`);
      await this.db
        .detached(() =>
          this.db.exec(
            `INSERT INTO provider_events(provider, event_id, event_type, payload_encrypted, payload_hash, signature_verified, status)
             VALUES ($1,$2,$3,$4,$5,true,'RETRY')
             ON CONFLICT (provider, event_id) DO UPDATE SET status = 'RETRY', updated_at = now() WHERE provider_events.status <> 'PROCESSED'`,
            [this.provider.name, event.eventId, event.eventType, this.crypto.encrypt(rawBody!.toString('utf8')), this.crypto.sha256Hex(rawBody!)],
          ),
        )
        .catch(() => undefined);
      throw Errors.unavailable('WEBHOOK_RETRY', 'The event could not be processed now; retry later');
    }
  }

  private async process(event: VerifiedProviderEvent, rawBody: Buffer): Promise<WebhookAck> {
    const ack: WebhookAck = { accepted: true, reference: event.eventId.slice(0, 200) };
    const payloadHash = this.crypto.sha256Hex(rawBody);
    const inserted = await this.db.maybeOne<{ id: string }>(
      `INSERT INTO provider_events(provider, event_id, event_type, payload_encrypted, payload_hash, signature_verified)
       VALUES ($1,$2,$3,$4,$5,true) ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`,
      [this.provider.name, event.eventId, event.eventType, this.crypto.encrypt(rawBody.toString('utf8')), payloadHash],
    );
    let eventRowId: string;
    if (inserted) {
      eventRowId = inserted.id;
    } else {
      const existing = await this.db.one(`SELECT id, status, payload_hash FROM provider_events WHERE provider = $1 AND event_id = $2 FOR UPDATE`, [
        this.provider.name,
        event.eventId,
      ]);
      if (existing.status === 'PROCESSED' || existing.status === 'QUARANTINED') return ack; // duplicate delivery
      if (existing.payload_hash !== payloadHash) return this.finish(existing.id, 'QUARANTINED', ack); // same id, other bytes
      eventRowId = existing.id;
    }

    // Refund lifecycle events (BE-020) are applied by the refunds feature inside this transaction.
    if (event.refund) return this.finish(eventRowId, await this.refundEvents.dispatch(event), ack);

    // Find the local attempt: by provider reference, else by the echoed attempt id (event raced the reference save).
    let a = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE provider = $1 AND provider_reference = $2`, [
      this.provider.name,
      event.providerReference,
    ]);
    if (!a && event.attemptId && isUuid(event.attemptId)) {
      a = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE id = $1 AND provider = $2 AND provider_reference IS NULL`, [
        event.attemptId,
        this.provider.name,
      ]);
    }
    if (!a) {
      // The event may have raced our own commit of the provider reference (a provider that does not echo our
      // attempt id). While the event is recent, ask the provider to redeliver (5xx → status RETRY, evidence kept)
      // instead of acknowledging and dropping a possible capture; after the bounded hold it is quarantined as
      // unmatched evidence for operators.
      const first = await this.db.one<{ ageSeconds: number }>(
        `SELECT EXTRACT(EPOCH FROM now() - received_at)::int AS "ageSeconds" FROM provider_events WHERE id = $1`,
        [eventRowId],
      );
      if (event.outcome === 'SUCCEEDED' && first.ageSeconds < this.config.env.PAYMENT_HOLD_MAX_SECONDS) {
        throw new UnmatchedProviderEventError();
      }
      await this.audit.record({
        action: 'payment.webhook_unmatched',
        resourceType: 'provider_event',
        resourceId: eventRowId,
        detail: { provider: this.provider.name, outcome: event.outcome },
      });
      return this.finish(eventRowId, 'QUARANTINED', ack);
    }

    const c = await this.db.one(`SELECT id, business_id, campaign_version_id FROM checkouts WHERE id = $1`, [a.checkout_id]);
    const mismatch =
      event.amountMinor !== a.amount_minor ||
      event.currency !== a.currency ||
      event.merchantAccount !== this.provider.merchantAccountFor(checkoutPayeeKey(c)) ||
      (a.provider_reference && a.provider_reference !== event.providerReference);
    if (mismatch) {
      if (event.outcome === 'SUCCEEDED') {
        await this.reconciliation.openCase({
          checkoutId: a.checkout_id,
          attemptId: a.id,
          kind: 'AMOUNT_MISMATCH',
          evidence: {
            providerEventId: event.eventId,
            reportedAmountMinor: event.amountMinor,
            expectedAmountMinor: a.amount_minor,
            reportedCurrency: event.currency,
            destinationMatches: event.merchantAccount === this.provider.merchantAccountFor(checkoutPayeeKey(c)),
          },
        });
      }
      return this.finish(eventRowId, 'QUARANTINED', ack);
    }

    if (event.outcome === 'SUCCEEDED') {
      await this.finalization.applySuccessfulAttempt({
        checkoutId: a.checkout_id,
        attemptId: a.id,
        provider: { providerReference: event.providerReference, eventId: event.eventId },
      });
    } else if (event.outcome === 'FAILED' || event.outcome === 'CANCELLED') {
      await this.finalization.applyFailedAttempt(a.checkout_id, a.id, event.outcome);
    } else {
      await this.markPending(a);
    }
    return this.finish(eventRowId, 'PROCESSED', ack);
  }

  private async markPending(a: Row): Promise<void> {
    await this.db.exec(
      `UPDATE payment_attempts SET status = 'PENDING', updated_at = now() WHERE id = $1 AND status = 'CREATED'`,
      [a.id],
    );
  }

  private async finish(eventRowId: string, status: 'PROCESSED' | 'QUARANTINED', ack: WebhookAck): Promise<WebhookAck> {
    await this.db.exec(`UPDATE provider_events SET status = $2, processed_at = now(), updated_at = now() WHERE id = $1`, [eventRowId, status]);
    return ack;
  }
}
