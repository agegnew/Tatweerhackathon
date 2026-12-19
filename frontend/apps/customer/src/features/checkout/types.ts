// Shapes of the AirPay checkout API as the customer app reads them (verified against the local API, 15 Dec 2026).
// Money is integer fils; the server is the only one that prices anything.

export interface Money {
  currency?: string;
  subtotalMinor: number;
  discountMinor: number;
  deliveryMinor: number;
  feeMinor: number;
  taxIncludedMinor?: number;
  totalMinor: number;
}

export interface CheckoutLine {
  id: string;
  businessId?: string;
  variantId?: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor?: number;
}

/** OPEN → PAYMENT_PENDING → PAID, or CANCELLED / EXPIRED. A decline brings it back to OPEN with a new version. */
export type CheckoutStatus = 'DRAFT' | 'OPEN' | 'PAYMENT_PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';

export interface Checkout {
  id: string;
  status: CheckoutStatus | string;
  source?: string;
  businessId?: string;
  branchId?: string;
  campaignId?: string;
  lines: CheckoutLine[];
  money: Money;
  allowedMethods?: string[];
  version: number;
  isSimulated?: boolean;
  reservationExpiresAt?: string;
  paymentAttemptId?: string;
  orderIds?: string[];
  loyaltyStatus?: string;
}

/** POST /v1/orders and POST /v1/campaigns/{id}/orders answer an OrderIntent. */
export interface OrderIntent {
  checkout: Checkout;
  quoteId: string;
  paymentRequired: boolean;
}

export interface PaymentAttempt {
  id: string;
  checkoutId?: string;
  method?: string;
  status: 'CREATED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | string;
  amountMinor: number;
  actionRequired?: string;
  isSimulated?: boolean;
}

/** An order as `/v1/orders/{id}` and `/v1/me/orders` return it (the fields this feature reads). */
export interface OrderSummary {
  id: string;
  reference?: string;
  businessId: string;
  channel: string;
  status?: string;
  orderGroupId?: string | null;
  lines: Array<{ id?: string; variantId?: string; name: string; quantity: number; unitPriceMinor?: number }>;
  money?: { totalMinor: number };
}

/** Public offer (GET /v1/businesses/{id}/offers). */
export interface PublicOffer {
  id: string;
  title: { en?: string; ar?: string } | string;
  kind?: string;
  rules?: {
    minimumSpendMinor?: number;
    /** Empty or absent: every item. */
    eligibleVariantIds?: string[];
    percentBps?: number;
    fixedMinor?: number;
    buyQuantity?: number;
    freeQuantity?: number;
    bundlePriceMinor?: number;
  };
}

/** GET /businesses/:id/branches/:branchId/fulfillment: how a branch hands over online orders. Absent: pickup only. */
export interface BranchFulfillment {
  pickup?: boolean;
  delivery?: boolean;
  deliveryFeeMinor?: number;
  deliveryArea?: string | null;
}
