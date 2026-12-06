import { Module } from '@nestjs/common';
import { PaymentProviderModule } from '../../core/integrations/payments/payment-provider.module';
import { AirpayModule } from '../airpay/airpay.module';
import { DemoWalletModule } from '../demo-wallet/demo-wallet.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersModule } from '../orders/orders.module';
import { DemoPaymentSimulatorController } from './demo-payment-simulator.controller';
import { PaymentAttemptsService } from './payment-attempts.service';
import { PaymentRecoveryService } from './payment-recovery.service';
import { PaymentsController } from './payments.controller';
import { ProviderCallIdempotency } from './provider-call-idempotency';
import { ProviderRefundEvents } from './provider-refund-events';
import { ProviderWebhooksService } from './provider-webhooks.service';
import { ReconciliationService } from './reconciliation.service';
import { SaleFinalizationService } from './sale-finalization.service';

/**
 * BE-012/BE-013 payments: attempts, manual confirmation, the single finalization commit, verified provider webhooks,
 * the bounded-pending job (`payments.pending-timeout`) and reconciliation. Publishes payment.succeeded and
 * payment.reconciliation_required (orders publishes order.* from the same transaction).
 * Exports SaleFinalizationService (applySuccessfulAttempt/applyFailedAttempt), PaymentAttemptsService
 * (appliedAttemptFor/lockAttempt/setRefundStatus) and ReconciliationService (openCase) for refunds/online orders,
 * and ProviderRefundEvents through which the refunds feature (BE-020) receives verified provider refund events.
 */
@Module({
  imports: [MembershipsModule, InventoryModule, OrdersModule, AirpayModule, PaymentProviderModule, DemoWalletModule],
  controllers: [PaymentsController, DemoPaymentSimulatorController],
  providers: [
    PaymentAttemptsService,
    SaleFinalizationService,
    ProviderWebhooksService,
    ReconciliationService,
    PaymentRecoveryService,
    ProviderCallIdempotency,
    ProviderRefundEvents,
  ],
  exports: [PaymentAttemptsService, SaleFinalizationService, ReconciliationService, ProviderRefundEvents],
})
export class PaymentsModule {}
