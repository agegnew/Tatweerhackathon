import { Injectable } from '@nestjs/common';
import { EventConsumer } from './outbox.types';

/** Feature modules register consumers in onModuleInit; core never imports feature code. */
@Injectable()
export class ConsumerRegistry {
  private readonly consumers = new Map<string, EventConsumer>();

  register(consumer: EventConsumer): void {
    if (this.consumers.has(consumer.name)) throw new Error(`Duplicate outbox consumer ${consumer.name}`);
    this.consumers.set(consumer.name, consumer);
  }

  forType(type: string): EventConsumer[] {
    return [...this.consumers.values()].filter((c) => c.eventTypes.includes(type) || c.eventTypes.includes('*'));
  }

  all(): EventConsumer[] {
    return [...this.consumers.values()];
  }
}
