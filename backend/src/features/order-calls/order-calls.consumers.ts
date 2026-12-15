import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { OrderCallsService } from './order-calls.service';

/** `order.confirmed` { orderId, businessId, channel } → one "new order" call for an ONLINE order (opt-in). */
@Injectable()
export class OrderCallConsumers implements OnModuleInit {
  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly calls: OrderCallsService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'order-calls.new-order',
      eventTypes: ['order.confirmed'],
      handle: (event) => this.calls.onOrderConfirmed(event),
    });
  }
}
