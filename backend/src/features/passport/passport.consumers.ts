import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { PassportService } from './passport.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function orderIdOf(event: DomainEvent): string | null {
  const id = (event.payload as { orderId?: unknown }).orderId;
  return typeof id === 'string' && UUID_RE.test(id) ? id : null;
}

/**
 * Outbox consumers of the passport (guide §3 rule 9, §4 contracts). Each runs inside the dispatcher's
 * transaction together with its consumer_inbox row; the service joins that transaction. Payloads are hints:
 * the order id is the only field used, and qualification is recomputed from current database facts, so
 * redelivery, duplicate completion events, claim races and reordering converge (domain unique keys + per-order
 * advisory lock in PassportService).
 */
@Injectable()
export class PassportEventConsumers implements OnModuleInit {
  private readonly logger = new Logger('PassportConsumers');

  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly passports: PassportService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'passport.purchase-stamps',
      eventTypes: ['order.completed', 'order.claimed'],
      handle: async (event) => {
        const orderId = orderIdOf(event);
        if (!orderId) {
          this.logger.warn(`ignoring ${event.type} ${event.eventId}: payload has no valid orderId`);
          return;
        }
        await this.passports.awardPurchaseStamps(orderId, { eventType: event.type, eventId: event.eventId });
      },
    });
    this.registry.register({
      name: 'passport.refund-reevaluation',
      eventTypes: ['refund.succeeded'],
      handle: async (event) => {
        // UNAPPLIED_CAPTURE refunds have no order and never affect loyalty (11-DATABASE-DESIGN §6).
        const orderId = orderIdOf(event);
        if (!orderId) return;
        await this.passports.reevaluateAfterRefund(orderId);
      },
    });
  }
}
