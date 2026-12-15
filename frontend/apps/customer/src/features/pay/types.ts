// AirPay shapes as the local API returns them (verified 2026-12-15 with visitor, visitor2, owner1 and guest sessions).
// Fields marked "B…" are backend additions that may be absent: always read them defensively.

export type PaymentMethod = 'CASH' | 'EXTERNAL_CARD' | 'PROVIDER_CARD' | 'APPLE_PAY' | 'GOOGLE_PAY' | 'DEMO_WALLET';

export interface CheckoutLine {
  id: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  variantId?: string;
}

export interface CheckoutMoney {
  currency?: string;
  subtotalMinor: number;
  discountMinor: number;
  deliveryMinor: number;
  feeMinor: number;
  taxIncludedMinor?: number;
  totalMinor: number;
}

export interface Checkout {
  id: string;
  businessId: string;
  branchId?: string;
  /** DRAFT | OPEN | PAYMENT_PENDING | PAID | CANCELLED | EXPIRED */
  status: string;
  source?: string;
  lines: CheckoutLine[];
  money: CheckoutMoney;
  allowedMethods: string[];
  version: number;
  isSimulated?: boolean;
  reservationExpiresAt?: string;
  /** The latest attempt (after a failure it still points at the failed one). Payer view only. */
  paymentAttemptId?: string;
  orderIds?: string[];
  loyaltyStatus?: string;
  /** B1. */
  branchDisplayName?: string | null;
  /**
   * Not sent by the API: B3 ships as `POST /checkouts/{id}/receipt-claim` (see payment-outcome.tsx). Read only as a
   * harmless extra, in case a later API also puts the proof here.
   */
  receiptClaim?: ReceiptClaimProof;
}

export interface CheckoutLink {
  checkout: Checkout;
  tokenExpiresAt?: string;
  claimState: 'UNCLAIMED' | 'CLAIMED_BY_YOU' | 'CLAIMED_BY_OTHER' | string;
  businessDisplayName?: string;
}

export interface PaymentAttempt {
  id: string;
  checkoutId?: string;
  method: string;
  /** CREATED | PENDING | SUCCEEDED | FAILED | CANCELLED (+ refund states) */
  status: string;
  amountMinor: number;
  assurance?: string;
  /** NONE | HOSTED_PAYMENT | MERCHANT_CONFIRMATION | RECONCILIATION */
  actionRequired?: string;
  isSimulated?: boolean;
  /** Not sent by the API (B3 is a POST); read only as a harmless extra. */
  receiptClaim?: ReceiptClaimProof;
}

export interface ReceiptClaimProof {
  claimUrl: string;
  claimExpiresAt?: string;
  orderIds?: string[];
  receiptReference?: string;
}

export interface ReceiptClaimPreview {
  businessNames: string[];
  receiptReference: string;
  orderId: string;
  claimExpiresAt?: string;
}

export interface DemoWallet {
  accountId?: string;
  currency?: string;
  balanceMinor: number;
  isSimulated?: boolean;
  transactions: Array<{ id: string; amountMinor: number; reason: string; createdAt: string }>;
}

export interface PublicBusiness {
  id: string;
  slug?: string;
  name: { en?: string; ar?: string } | string;
  publicContact?: { phone?: string; email?: string; website?: string };
}

export interface Branch {
  id: string;
  name?: { en?: string; ar?: string } | string;
}
