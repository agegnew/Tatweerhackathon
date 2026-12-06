import type { Row } from '../../core/database/db';
import type { BusinessDto } from '../businesses/business.dto';
import { Assurance, lineName, MoneySummary, PricedLineDto, SaleChannel, SaleLineSnapshot } from './sale-snapshot';

export type OrderStatus = 'CONFIRMED' | 'PREPARING' | 'READY' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED';
export type FinancialStatus = 'PAID' | 'REFUND_PENDING' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'DISPUTED';
export type StampStatus = 'UNCLAIMED' | 'PENDING_FULFILLMENT' | 'PENDING_SYNC' | 'AWARDED' | 'INELIGIBLE' | 'REVERSED';
export type FulfillmentMode = 'HANDOVER' | 'PICKUP' | 'MERCHANT_DELIVERY' | 'HUB_DELIVERY';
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
}

/** OpenAPI Order. */
export interface OrderDto {
  id: string;
  reference: string;
  businessId: string;
  checkoutId: string;
  orderGroupId?: string;
  channel: SaleChannel;
  status: OrderStatus;
  financialStatus: FinancialStatus;
  lines: PricedLineDto[];
  money: MoneySummary;
  completedAt?: string;
  assurance: Assurance;
  stampStatus: StampStatus;
  canReview?: true;
  version: number;
  fulfillment: FulfillmentViewDto;
}

/** OpenAPI Receipt. */
export interface ReceiptDto {
  order: OrderDto;
  issuedAt: string;
  seller: BusinessDto;
  taxLabel?: string;
  refunds: Array<{ refundId: string; amountMinor: number; status: string }>;
  isDemo: true;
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
}

const INSTRUCTIONS: Record<FulfillmentMode, string> = {
  HANDOVER: 'Items are handed over at the merchant counter.',
  PICKUP: 'Collect your order at the merchant pickup point.',
  MERCHANT_DELIVERY: 'The merchant delivers this order.',
  HUB_DELIVERY: 'This order is delivered through the community hub.',
};

export function toFulfillmentView(f: Row | undefined, contact?: { deliveryAddress?: string; contactPhone?: string }): FulfillmentViewDto {
  const mode: FulfillmentMode = (f?.mode as FulfillmentMode) ?? 'HANDOVER';
  const view: FulfillmentViewDto = { mode, status: (f?.status as FulfillmentStatus) ?? 'PENDING', publicInstructions: INSTRUCTIONS[mode] };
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
