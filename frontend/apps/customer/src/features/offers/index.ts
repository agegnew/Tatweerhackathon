// Merchant offers as visitors see them (cust-discovery): the store's "Offers today" row, offer cards for the product
// page, Live Liwa and event organizers, and the wording built from the structured rules only.
export { StoreOffers, useBusinessOffers } from './store-offers';
export { OfferCard, useOfferText, useVariantNames, type OfferText, type OfferTextContext } from './offer-card';
export { offerBenefit, offerConditions, offerCovers, percentLabel, scopeNames } from './summary';
export type { Offer, OfferAudience, OfferKind, OfferRules } from './types';
