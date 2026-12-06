import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { OfferStore } from './offer-store';
import { OffersConsumers } from './offers.consumers';
import { OffersController } from './offers.controller';
import { OffersPricingRules } from './offers-pricing-rules';
import { OffersService } from './offers.service';

/**
 * BE-022 merchant offers and pricing eligibility. Owns `offers`, `offer_versions`, `offer_usages`.
 * Exports OffersPricingRules, which AirpayModule binds as its `CheckoutPricingRules` (quote eligibility, atomic cap
 * reservation at checkout open, per-customer check at payer claim), and OffersService.
 * Consumes checkout.expired / checkout.cancelled / order.confirmed (usage lifecycle); job `offers.end-expired`.
 * Publishes offer.published / offer.paused. Must not import AirpayModule (AirpayModule imports this module).
 */
@Module({
  imports: [MembershipsModule],
  controllers: [OffersController],
  providers: [OfferStore, OffersService, OffersPricingRules, OffersConsumers],
  exports: [OffersService, OffersPricingRules],
})
export class OffersModule {}
