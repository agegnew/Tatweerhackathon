import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersModule } from '../orders/orders.module';
import { OrderCallConsumers } from './order-calls.consumers';
import { OrderCallSettingsController, OrderCallWebhooksController } from './order-calls.controller';
import { OrderCallsService } from './order-calls.service';

/** "New order" phone calls for merchants: Twilio dials, Fish Audio speaks, key 1 starts preparing. */
@Module({
  imports: [MembershipsModule, OrdersModule],
  controllers: [OrderCallSettingsController, OrderCallWebhooksController],
  providers: [OrderCallsService, OrderCallConsumers],
})
export class OrderCallsModule {}
