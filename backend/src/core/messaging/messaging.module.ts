import { Global, Module } from '@nestjs/common';
import { ConsumerRegistry } from './consumer-registry';
import { OutboxDispatcher } from './outbox.dispatcher';
import { OutboxRunner } from './outbox.runner';
import { OutboxService } from './outbox.service';
import { OutboxSignal } from './outbox.signal';

@Global()
@Module({
  providers: [OutboxService, OutboxSignal, ConsumerRegistry, OutboxDispatcher, OutboxRunner],
  exports: [OutboxService, ConsumerRegistry, OutboxDispatcher, OutboxRunner],
})
export class MessagingModule {}
