import { Module } from '@nestjs/common';
import { OrdersPrivacyContributor } from './orders.privacy';
import { BusinessesModule } from '../businesses/businesses.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { ReceiptClaimsService } from './receipt-claims.service';

/**
 * BE-015 merchant orders, fulfillment and receipts + BE-011 guest receipt claims. Lowest layer of the sale loop:
 * it never imports the checkout or payment features (the payments finalization passes it a frozen sale).
 * Exports OrdersService (createForPaidSale, hydrate, stampStatuses, ordersForCheckout, lockOrder, getOrderRecord,
 * setFinancialStatus) and ReceiptClaimsService (issueForCheckout).
 * Publishes order.confirmed, order.completed, order.claimed, order.cancelled.
 */
@Module({
  imports: [MembershipsModule, BusinessesModule],
  controllers: [OrdersController],
  providers: [OrdersService, ReceiptClaimsService, OrdersPrivacyContributor],
  exports: [OrdersService, ReceiptClaimsService],
})
export class OrdersModule {}
