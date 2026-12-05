import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { DomainEvent, EventConsumer } from '../../core/messaging/outbox.types';
import { InboxService } from './inbox.service';
import { TRANSACTIONAL_EVENT_TYPES } from './templates';

/**
 * Operational in-app notices for order/refund/passport/reward events (guide §4). Idempotent twice over:
 * consumer_inbox dedupes redelivery of the same event, and the notification deduplication key
 * (`tx:<type>:<subject>:<recipient>`) dedupes a duplicate publication of the same fact. No marketing consent
 * is required — these are transactional messages.
 */
@Injectable()
export class TransactionalNotificationsConsumer implements EventConsumer, OnModuleInit {
  readonly name = 'notifications.transactional-inbox';
  readonly eventTypes = TRANSACTIONAL_EVENT_TYPES;

  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly inbox: InboxService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.inbox.createTransactional(event);
  }
}
