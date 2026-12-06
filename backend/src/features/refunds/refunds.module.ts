import { Module } from '@nestjs/common';
import { PaymentProviderModule } from '../../core/integrations/payments/payment-provider.module';
import { DemoWalletModule } from '../demo-wallet/demo-wallet.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { DemoRefundSimulatorController } from './demo-refund-simulator.controller';
import { RefundSettlementService } from './refund-settlement.service';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';

/**
 * BE-020 cancellations, refunds and compensation. Owns `refunds` and `refund_lines`.
 * Uses OrdersService (lockOrder/getOrderRecord/setFinancialStatus), PaymentAttemptsService
 * (appliedAttemptFor/lockAttempt/setRefundStatus), ReconciliationService (caseInRegion/setStatus/openCase),
 * InventoryService.restock and the PaymentProvider refund port. Registers the provider refund event handler with
 * payments' ProviderRefundEvents and the job `refunds.provider-sync`.
 * Publishes `refund.succeeded` (consumed by passport, challenges/rewards and notifications).
 * Unpaid checkout cancellation (cancelCheckout) and order cancellation (advanceFulfillment → CANCELLED) live in
 * payments/orders; a cancelled paid order is refunded here.
 */
@Module({
  imports: [MembershipsModule, OrdersModule, PaymentsModule, InventoryModule, PaymentProviderModule, DemoWalletModule],
  controllers: [RefundsController, DemoRefundSimulatorController],
  providers: [RefundsService, RefundSettlementService],
  exports: [RefundsService, RefundSettlementService],
})
export class RefundsModule {}
