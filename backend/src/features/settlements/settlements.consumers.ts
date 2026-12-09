import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { isUuid } from '../memberships/access.service';
import { SettlementsService } from './settlements.service';

function idOf(event: DomainEvent, field: 'orderGroupId' | 'orderId'): string | null {
  const id = (event.payload as Record<string, unknown>)[field];
  return isUuid(id) ? id : null;
}

/**
 * Outbox consumers of settlements (guide §3 rule 9). Each runs inside the dispatcher's transaction with its
 * consumer_inbox row; payloads are hints (only ids are used) and every effect is recomputed from database facts under
 * the box lock, so redelivery, duplicates and reordering converge (UNIQUE order/business, UNIQUE refund-line source
 * keys).
 */
@Injectable()
export class SettlementEventConsumers implements OnModuleInit {
  private readonly logger = new Logger('SettlementConsumers');

  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly settlements: SettlementsService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'settlements.box-statements',
      eventTypes: ['box.order_group.paid'],
      handle: async (event) => {
        const groupId = idOf(event, 'orderGroupId');
        if (!groupId) {
          this.logger.warn(`ignoring ${event.type} ${event.eventId}: payload has no valid orderGroupId`);
          return;
        }
        await this.settlements.recordBoxStatements(groupId);
      },
    });
    this.registry.register({
      name: 'settlements.refund-adjustments',
      eventTypes: ['refund.succeeded'],
      handle: async (event) => {
        // UNAPPLIED_CAPTURE refunds have no order and no payout.
        const orderId = idOf(event, 'orderId');
        if (orderId) await this.settlements.applyRefunds(orderId);
      },
    });
    this.registry.register({
      name: 'settlements.order-status',
      eventTypes: ['order.completed', 'order.cancelled'],
      handle: async (event) => {
        const orderId = idOf(event, 'orderId');
        if (orderId) await this.settlements.refreshForOrder(orderId);
      },
    });
  }
}
