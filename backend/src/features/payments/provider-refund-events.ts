import { Injectable } from '@nestjs/common';
import type { VerifiedProviderEvent } from '../../core/integrations/payments/payment-provider';

/** What happened to a verified refund event: applied/handled, or kept as evidence without changing money state. */
export type RefundEventDisposition = 'PROCESSED' | 'QUARANTINED';

export interface ProviderRefundEventHandler {
  /** Runs inside the webhook ingestion transaction (after signature verification and event-id dedupe). */
  handleRefundEvent(event: VerifiedProviderEvent): Promise<RefundEventDisposition>;
}

/**
 * Hand-off of verified provider REFUND events from webhook ingestion (payments, owner of `provider_events`) to the
 * refunds feature (BE-020, owner of `refunds`) without payments depending on refunds. The refunds module registers
 * its handler on init. Without a handler, refund events are quarantined (evidence kept, no money state changed).
 */
@Injectable()
export class ProviderRefundEvents {
  private handler: ProviderRefundEventHandler | null = null;

  register(handler: ProviderRefundEventHandler): void {
    if (this.handler && this.handler !== handler) throw new Error('A provider refund event handler is already registered');
    this.handler = handler;
  }

  async dispatch(event: VerifiedProviderEvent): Promise<RefundEventDisposition> {
    if (!this.handler) return 'QUARANTINED';
    return this.handler.handleRefundEvent(event);
  }
}
