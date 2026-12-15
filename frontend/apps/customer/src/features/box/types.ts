// Liwa Box shapes as the public campaign API returns them (verified against the local API, 15 Dec 2026).
// Money is integer fils. `variant.priceMinor` is the shop's own price; the box price is `priceMinor`.
import type { LocalizedText } from '@/core/format';
import type { Money } from '@/features/checkout';

export interface BoxRules {
  itemCount: number;
  minimumDistinctBusinesses: number;
  maximumDistinctBusinesses: number;
  maximumPerSku: number;
  maxBoxes?: number;
  allowOtherPromotions?: boolean;
}

export type BoxFulfillmentMode = 'HUB_PICKUP' | 'HUB_DELIVERY' | 'SPLIT_SHIPPING';

export interface FulfillmentPlan {
  mode: BoxFulfillmentMode | string;
  operatorName?: string;
  customerInstructions?: string;
  coverage?: string[];
  deliveryMinor?: number;
  cutoffAt?: string | null;
  isSimulated?: boolean;
}

export interface EligibleProduct {
  /** The id the quote and the order use for this item. */
  campaignProductId: string;
  businessId: string;
  variant: {
    id: string;
    productId?: string;
    label: string;
    priceMinor: number;
    unit?: string;
    active?: boolean;
  };
  /** Already min(the shop's cap, rules.maximumPerSku). */
  maximumPerBox: number;
  /** min(campaign allocation left, branch stock). 0 is still listed (shown as sold out). */
  availableQuantity: number;
}

export interface Campaign {
  id: string;
  regionId?: string;
  name: LocalizedText;
  kind: string;
  status: 'PUBLISHED' | 'PAUSED' | 'ENDED' | string;
  version: number;
  startsAt?: string;
  endsAt?: string;
  priceMinor: number;
  rules: BoxRules;
  fulfillmentPlan: FulfillmentPlan;
  eligibleProducts: EligibleProduct[];
  /** Planned (backend gap G3/G4); used when present. */
  description?: LocalizedText;
  soldOut?: boolean;
}

export interface QuoteLine {
  /** The campaignProductId. */
  id: string;
  businessId: string;
  variantId: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface BoxQuote {
  quoteId: string;
  campaignId: string;
  campaignVersion: number;
  lines: QuoteLine[];
  money: Money;
  selectedCount: number;
  requiredCount: number;
  valid: boolean;
  /** "CODE: text" strings when re-quoting against an earlier quote. */
  issues: string[];
  expiresAt: string;
}

export interface BoxChildOrder {
  id: string;
  reference: string;
  businessId: string;
  channel: string;
  status: string;
  financialStatus?: string;
  lines: Array<{ id: string; variantId?: string; name: string; quantity: number }>;
  money: { totalMinor: number };
  stampStatus?: string;
  orderGroupId?: string | null;
  completedAt?: string;
  fulfillment?: { mode: string; status: string; publicInstructions?: string };
}

export interface OrderGroup {
  id: string;
  reference: string;
  campaignId: string;
  orders: BoxChildOrder[];
  money: Money;
  fulfillment: {
    mode: string;
    status: 'PENDING' | 'PREPARING' | 'READY' | 'SHIPPED' | 'DELIVERED' | 'FAILED' | 'RETURNED' | string;
    publicInstructions?: string;
    assignedOperatorDisplayName?: string;
    contactPhone?: string;
    deliveryAddress?: string;
  };
  isSimulated?: boolean;
  /** Planned (backend gap G5); used when present. */
  campaignName?: LocalizedText;
}

/** campaignProductId → quantity chosen. */
export type Selection = Record<string, number>;
