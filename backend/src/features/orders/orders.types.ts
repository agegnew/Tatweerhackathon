import type { Row } from '../../core/database/db';
import type { BusinessDto } from '../businesses/business.dto';
import { Assurance, lineName, MoneySummary, PaymentMethod, PricedLineDto, SaleChannel, SaleLineSnapshot } from './sale-snapshot';

export type OrderStatus = 'CONFIRMED' | 'PREPARING' | 'READY' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED';
export type FinancialStatus = 'PAID' | 'REFUND_PENDING' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'DISPUTED';
export type StampStatus = 'UNCLAIMED' | 'PENDING_FULFILLMENT' | 'PENDING_SYNC' | 'AWARDED' | 'INELIGIBLE' | 'REVERSED';
export type FulfillmentMode = 'HANDOVER' | 'PICKUP' | 'MERCHANT_DELIVERY' | 'HUB_PICKUP' | 'HUB_DELIVERY' | 'SPLIT_SHIPPING';
/** Liwa Box fulfillment modes (BE-031, 08 §8): consolidated pickup/delivery through a hub, or declared split shipping. */
export type BoxFulfillmentMode = 'HUB_PICKUP' | 'HUB_DELIVERY' | 'SPLIT_SHIPPING';
/** Box modes in which merchants hand items to a hub operator, who completes the box (merchant READY ≠ delivered). */
export const CONSOLIDATED_BOX_MODES: readonly FulfillmentMode[] = ['HUB_PICKUP', 'HUB_DELIVERY'];
export type FulfillmentStatus = 'PENDING' | 'PREPARING' | 'READY' | 'SHIPPED' | 'DELIVERED' | 'FAILED' | 'RETURNED';

/** OpenAPI FulfillmentView (private per-role projection; in-person handover carries no address/contact). */
export interface FulfillmentViewDto {
  mode: FulfillmentMode;
  status: FulfillmentStatus;
  publicInstructions: string;
  carrierReference?: string;
  deliveredAt?: string;
  /** Online delivery destination: the buyer, and the merchant handling the order while it is still open. */
  deliveryAddress?: string;
  contactPhone?: string;
  /** Liwa Box group fulfillment (BE-031): the declared hub/packing operator. */
  assignedOperatorDisplayName?: string;
}

/** Order line: the frozen PricedLine plus, for merchant views, what can still be refunded (B5). */
export interface OrderLineDto extends PricedLineDto {
  /** Merchant views only: paid allocation not yet refunded or reserved by an open refund, capped by the order's remainder. */
  refundableMinor?: number;
}

/** Liwa Box child order, merchant views only (B5): the campaign and this merchant's payout frozen at payment. */
export interface OrderBoxDto {
  campaignId: string;
  payoutMinor: number;
}

/** OpenAPI Order. */
export interface OrderDto {
  id: string;
  reference: string;
  businessId: string;
  /** The selling branch (B5). */
  branchId?: string;
  checkoutId: string;
  orderGroupId?: string;
  channel: SaleChannel;
  status: OrderStatus;
  financialStatus: FinancialStatus;
  lines: OrderLineDto[];
  money: MoneySummary;
  /** Merchant views only (B5): money still refundable on this order (completed and open refunds counted as used). */
  refundableMinor?: number;
  /** Merchant views of a Liwa Box child order only (B5). */
  box?: OrderBoxDto;
  completedAt?: string;
  /** When the order was placed (paid). */
  createdAt?: string;
  /** How the order was paid, from the frozen receipt header (absent on orders without one). */
  paymentMethod?: PaymentMethod;
  assurance: Assurance;
  stampStatus: StampStatus;
  canReview?: true;
  /** The signed-in buyer's own review of this order (GET /reviews/{reviewId}); customer viewer only. */
  reviewId?: string;
  version: number;
  fulfillment: FulfillmentViewDto;
}

/** OpenAPI Receipt. */
export interface ReceiptDto {
  order: OrderDto;
  issuedAt: string;
  seller: BusinessDto;
  taxLabel?: string;
  /** How the sale was paid, from the frozen receipt header (B4). */
  paymentMethod?: PaymentMethod;
  /** The selling branch name frozen at payment (B4). */
  branchName?: string;
  refunds: ReceiptRefundDto[];
  isDemo: true;
}

/** One refund on a receipt (B4 adds the reason and, once money is confirmed returned, when). */
export interface ReceiptRefundDto {
  refundId: string;
  amountMinor: number;
  status: string;
  reason: string;
  confirmedAt?: string;
}

/** OpenAPI ReceiptClaimProof. The raw claim secret appears only here, once, in a protected response. */
export interface ReceiptClaimProofDto {
  claimUrl: string;
  claimExpiresAt: string;
  orderIds: string[];
  receiptReference: string;
}

/** Frozen receipt header stored in `orders.terms_snapshot` at finalization. */
export interface OrderTermsSnapshot {
  schemaVersion: 1;
  seller: { businessId: string; nameEn: string; nameAr: string | null; branchId: string; branchName: string };
  taxLabel: string;
  money: MoneySummary;
  payment: {
    attemptId: string;
    method: string;
    assurance: Assurance;
    isSimulated: boolean;
    providerReference: string | null;
    terminalReference: string | null;
    tenderedMinor: number | null;
    changeMinor: number | null;
  };
  appliedOffers: unknown[];
  /** Liwa Box child orders (BE-031): the accepted campaign terms and this merchant's agreed payout (simulated). */
  campaign?: BoxChildTermsSnapshot;
}

/** Merchant terms of one Liwa Box child order, frozen at payment (08 §7, §9): payout is NOT the buyer allocation. */
export interface BoxChildTermsSnapshot {
  campaignId: string;
  campaignVersionId: string;
  version: number;
  termsHash: string | null;
  orderGroupId: string;
  fulfillmentMode: BoxFulfillmentMode;
  payoutTotalMinor: number;
  lines: Array<{
    checkoutLineId: string;
    campaignProductId: string;
    variantId: string;
    quantity: number;
    referencePriceMinor: number;
    payoutPerUnitMinor: number;
    payoutMinor: number;
    paidAllocationMinor: number;
  }>;
  isSimulated: true;
}

const INSTRUCTIONS: Record<FulfillmentMode, string> = {
  HANDOVER: 'Items are handed over at the merchant counter.',
  PICKUP: 'Collect your order at the merchant pickup point.',
  MERCHANT_DELIVERY: 'The merchant delivers this order.',
  HUB_PICKUP: 'Liwa Box items: the merchant hands them to the campaign hub, and the whole box is collected at the hub pickup point (simulated consolidation).',
  HUB_DELIVERY: 'This order is delivered through the community hub.',
  SPLIT_SHIPPING: 'Liwa Box items shipped directly by this merchant as a separate, declared parcel (simulated delivery).',
};

export function toFulfillmentView(
  f: Row | undefined,
  contact?: { deliveryAddress?: string; contactPhone?: string },
  publicInstructions?: string,
): FulfillmentViewDto {
  const mode: FulfillmentMode = (f?.mode as FulfillmentMode) ?? 'HANDOVER';
  const view: FulfillmentViewDto = {
    mode,
    status: (f?.status as FulfillmentStatus) ?? 'PENDING',
    publicInstructions: (publicInstructions ?? INSTRUCTIONS[mode]).slice(0, 2000),
  };
  if (f?.carrier_reference) view.carrierReference = String(f.carrier_reference).slice(0, 200);
  if (f?.delivered_at) view.deliveredAt = new Date(f.delivered_at).toISOString();
  // Remote orders only, already-authorized viewers only (see OrdersService.hydrate).
  if (contact?.deliveryAddress) view.deliveryAddress = contact.deliveryAddress.slice(0, 2000);
  if (contact?.contactPhone) view.contactPhone = contact.contactPhone.slice(0, 30);
  return view;
}

/** Order line from its frozen snapshot (defensive for rows written before snapshots carried every field). */
export function toOrderLineDto(l: Row, businessId: string, locale: 'en' | 'ar'): PricedLineDto {
  const s = (l.snapshot ?? {}) as Partial<SaleLineSnapshot>;
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : fallback);
  return {
    id: l.id,
    businessId,
    variantId: l.variant_id,
    name: typeof s.productNameEn === 'string' ? lineName({ productNameEn: s.productNameEn, productNameAr: s.productNameAr ?? null, label: s.label ?? '' }, locale) : 'Item',
    quantity: l.quantity,
    unitPriceMinor: num(s.unitPriceMinor, Math.floor(l.paid_minor / Math.max(1, l.quantity))),
    discountMinor: num(s.discountMinor, 0),
    paidAllocationMinor: l.paid_minor,
    taxIncludedMinor: l.tax_included_minor,
  };
}
