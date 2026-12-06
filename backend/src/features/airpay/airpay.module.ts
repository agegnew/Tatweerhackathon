import { Module } from '@nestjs/common';
import { AirpayPrivacyContributor } from './airpay.privacy';
import { PaymentProviderModule } from '../../core/integrations/payments/payment-provider.module';
import { DemoWalletModule } from '../demo-wallet/demo-wallet.module';
import { InventoryModule } from '../inventory/inventory.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { OffersModule } from '../offers/offers.module';
import { OffersPricingRules } from '../offers/offers-pricing-rules';
import { OrdersModule } from '../orders/orders.module';
import { ProductsModule } from '../products/products.module';
import { CheckoutSourceHooks } from './checkout-source-hooks';
import { CheckoutsController } from './checkouts.controller';
import { CheckoutsService } from './checkouts.service';
import { CheckoutPricingRules, QuoteEngine } from './pricing';

/**
 * BE-010/BE-011 AirPay checkout: server-priced drafts, open/QR links, payer claim and checkout expiry
 * (job `airpay.expire-checkouts`). Publishes checkout.opened, checkout.expired, checkout.cancelled.
 *
 * Pricing rules: merchant offers (BE-022) are bound as the CheckoutPricingRules (`OffersPricingRules`: quote
 * eligibility, atomic cap reservation at open, per-customer check at claim). `NoOffersPricingRules` remains the
 * list-price-only fallback implementation.
 * Exports CheckoutsService (state primitives used by the payments finalization and online orders) and QuoteEngine.
 * CheckoutSourceHooks lets a checkout source with its own commitments (BE-031 Liwa Box) join expiry/cancel/payment.
 */
@Module({
  imports: [MembershipsModule, ProductsModule, InventoryModule, OrdersModule, PaymentProviderModule, OffersModule, DemoWalletModule],
  controllers: [CheckoutsController],
  providers: [CheckoutsService, QuoteEngine, AirpayPrivacyContributor, { provide: CheckoutPricingRules, useExisting: OffersPricingRules }, CheckoutSourceHooks],
  exports: [CheckoutsService, QuoteEngine, CheckoutPricingRules, CheckoutSourceHooks],
})
export class AirpayModule {}
