// Shapes of the order reads this feature uses (GET /v1/orders/{id}, /receipt, /me/orders, /refunds/{id}), as the local
// API really returns them. Optional fields are the ones the API adds over time (createdAt, paymentMethod, B4 refund
// details): the UI reads them when present and falls back when not.
import type { LocalizedText } from '@/core/format';

export interface OrderLine {
  id: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor?: number;
  variantId?: string;
  paidAllocationMinor?: number;
}

export interface MoneySummary {
  currency?: string;
  subtotalMinor?: number;
  discountMinor?: number;
  deliveryMinor?: number;
  feeMinor?: number;
  taxIncludedMinor?: number;
  totalMinor: number;
}

export interface Fulfillment {
  mode: string;
  status: string;
  publicInstructions?: string;
  deliveryAddress?: string;
  contactPhone?: string;
  carrierReference?: string;
  deliveredAt?: string;
  assignedOperatorDisplayName?: string;
}

export interface Order {
  id: string;
  reference: string;
  businessId: string;
  checkoutId?: string;
  orderGroupId?: string;
  channel: string;
  status: string;
  financialStatus: string;
  lines: OrderLine[];
  money: MoneySummary;
  assurance: string;
  stampStatus?: string;
  canReview?: boolean;
  reviewId?: string;
  createdAt?: string;
  completedAt?: string;
  paymentMethod?: string;
  version?: number;
  fulfillment?: Fulfillment;
}

export interface RefundSummary {
  refundId: string;
  amountMinor: number;
  status: string;
  /** Backend addition B4; otherwise read from GET /refunds/{id}. */
  reason?: string;
  confirmedAt?: string;
}

export interface RefundDetail {
  id: string;
  amountMinor: number;
  status: string;
  reason?: string;
  confirmedAt?: string;
}

export interface Seller {
  id: string;
  slug?: string;
  name: LocalizedText | string;
  publicContact?: { phone?: string; email?: string; website?: string };
}

export interface Receipt {
  order?: Order;
  issuedAt?: string;
  seller?: Seller;
  refunds?: RefundSummary[];
  taxLabel?: string;
  isDemo?: boolean;
  /** Backend addition B4. */
  paymentMethod?: string;
  branchName?: string;
}

export const ORDER_DONE = new Set(['COMPLETED', 'CANCELLED']);
/** Stamp states that will not change on their own any more. */
export const STAMP_SETTLED = new Set(['AWARDED', 'INELIGIBLE', 'UNCLAIMED', 'REVERSED']);
