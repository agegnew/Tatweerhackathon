import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { SettlementEventConsumers } from './settlements.consumers';
import { SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

/**
 * BE-032 settlement statements and payout simulation. Owns `settlement_allocations` and `settlement_adjustments`.
 * Consumes `box.order_group.paid` (BE-031 seam: one statement per merchant child), `refund.succeeded` (BE-020:
 * appended payout reversals) and `order.completed` / `order.cancelled` (status). Serves listMerchantSettlements,
 * listRegionSettlements and simulateSettlementRelease; publishes `settlement.simulated_release`. Every record is
 * simulated: no live release, holding or transfer of funds exists until D-003/D-006 are approved.
 * Exports SettlementsService for internal reporting.
 */
@Module({
  imports: [MembershipsModule],
  controllers: [SettlementsController],
  providers: [SettlementsService, SettlementEventConsumers],
  exports: [SettlementsService],
})
export class SettlementsModule {}
