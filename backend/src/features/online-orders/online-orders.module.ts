import { Module } from '@nestjs/common';
import { AirpayModule } from '../airpay/airpay.module';
import { OnlineOrdersController } from './online-orders.controller';
import { OnlineOrdersService } from './online-orders.service';

/**
 * BE-025 after-visit single-merchant ordering: `POST /orders` (prepareOnlineOrder) → OrderIntent. Owns
 * `branch_fulfillment_options`. Opens ONLINE checkouts through CheckoutsService.openOnline (airpay); payment,
 * order creation (channel ONLINE, CONFIRMED) and fulfillment/stamp timing reuse payments, orders and passport.
 * Exports OnlineOrdersService (optionsFor).
 */
@Module({
  imports: [AirpayModule],
  controllers: [OnlineOrdersController],
  providers: [OnlineOrdersService],
  exports: [OnlineOrdersService],
})
export class OnlineOrdersModule {}
