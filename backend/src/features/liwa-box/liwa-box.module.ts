import { Module } from '@nestjs/common';
import { AirpayModule } from '../airpay/airpay.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersModule } from '../orders/orders.module';
import { ProductsModule } from '../products/products.module';
import { BoxReservationsService } from './box-reservations.service';
import { LiwaBoxController } from './liwa-box.controller';
import { LiwaBoxPrivacyContributor } from './liwa-box.privacy';
import { OrderGroupsService } from './order-groups.service';

/**
 * BE-031 Liwa Box checkout and merchant child orders: `POST /campaigns/{id}/orders` (prepareBoxOrder → OrderIntent),
 * `GET /order-groups/{id}`, and the assigned operator's `GET/POST /admin/regions/{regionId}/order-groups…`.
 * Owns `box_reservations`, `box_reservation_funding` and `order_groups` (+ the group fulfillment row); writes only the
 * box counters of BE-029's campaign capacity/products/funding. Reads the accepted BE-030 quote through the seam in
 * `box-quote.contract.ts` (exported for BE-030).
 *
 * Joins the existing sale loop through AirPay's CheckoutSourceHooks (registered as source BOX): checkout expiry or
 * cancellation releases the box exactly once, and the payments finalization commit creates one order group plus one
 * child order per merchant (channel BOX). Publishes checkout.opened (BOX), box.order_group.paid (settlement seam for
 * BE-032; no settlement_allocations are written here) and box.order_group.fulfillment_changed; children publish the
 * usual order.confirmed / order.completed.
 */
@Module({
  imports: [MembershipsModule, ProductsModule, InventoryModule, OrdersModule, AirpayModule],
  controllers: [LiwaBoxController],
  providers: [BoxReservationsService, OrderGroupsService, LiwaBoxPrivacyContributor],
  exports: [OrderGroupsService],
})
export class LiwaBoxModule {}
