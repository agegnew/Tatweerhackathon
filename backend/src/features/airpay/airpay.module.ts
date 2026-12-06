import { Module } from '@nestjs/common';
import { PaymentProviderModule } from '../../core/integrations/payments/payment-provider.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { OrdersModule } from '../orders/orders.module';
import { ProductsModule } from '../products/products.module';
import { CheckoutsController } from './checkouts.controller';
import { CheckoutsService } from './checkouts.service';
import { CheckoutPricingRules, NoOffersPricingRules, QuoteEngine } from './pricing';

/**
 * BE-010/BE-011 AirPay checkout: server-priced drafts, open/QR links, payer claim and checkout expiry
 * (job `airpay.expire-checkouts`). Publishes checkout.opened, checkout.expired, checkout.cancelled.
 *
 * Offers (BE-022) plug in by replacing the CheckoutPricingRules binding below with their evaluator
 * (`{ provide: CheckoutPricingRules, useClass: OffersPricingRules }`); the default applies list prices only.
 * Exports CheckoutsService (state primitives used by the payments finalization) and QuoteEngine.
 */
@Module({
  imports: [MembershipsModule, ProductsModule, InventoryModule, OrdersModule, PaymentProviderModule],
  controllers: [CheckoutsController],
  providers: [CheckoutsService, QuoteEngine, { provide: CheckoutPricingRules, useClass: NoOffersPricingRules }],
  exports: [CheckoutsService, QuoteEngine, CheckoutPricingRules],
})
export class AirpayModule {}
