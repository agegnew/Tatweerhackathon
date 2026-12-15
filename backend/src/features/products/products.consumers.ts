import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { ProductsService } from './products.service';

/**
 * Applies explicit moderation decisions to catalog products. Event contract (producer: moderation):
 * `moderation.decided` { reportId, resourceType: 'PRODUCT', resourceId, decision: 'HIDE'|'RESTORE'|'DISMISS', regionId }.
 * Idempotent (consumer inbox + "newer than the last applied decision" guard) and tolerant of reordering.
 */
@Injectable()
export class ProductEventConsumers implements OnModuleInit {
  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly products: ProductsService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'products.moderation-decisions',
      eventTypes: ['moderation.decided'],
      handle: (event) => this.products.applyModerationDecision(event),
    });
  }
}
