// Public offer DTO (contract #Offer, offer-terms.ts toOfferDto). Public reads list only PUBLISHED offers whose latest
// published terms run now (startsAt <= now < endsAt).
import type { LocalizedText } from '@/core/format';

export type OfferKind = 'PERCENT' | 'FIXED' | 'BOGO' | 'BUNDLE' | 'PASSPORT' | 'RETURNING_CUSTOMER';
export type OfferAudience = 'ALL' | 'RETURNING_CUSTOMER' | 'PASSPORT_HOLDER' | 'FOLLOWER';

export interface OfferRules {
  eligibleVariantIds: string[];
  percentBps?: number;
  fixedMinor?: number;
  buyQuantity?: number;
  freeQuantity?: number;
  bundlePriceMinor?: number;
  minimumSpendMinor: number;
  audience: OfferAudience;
  perCustomerLimit: number;
  maxRedemptions: number;
  stackable: boolean;
}

export interface Offer {
  id: string;
  businessId: string;
  title: LocalizedText;
  kind: OfferKind;
  rules: OfferRules;
  startsAt: string;
  endsAt: string;
  status: 'PUBLISHED' | 'DRAFT' | 'PAUSED' | 'ENDED' | 'ARCHIVED';
  version: number;
}
