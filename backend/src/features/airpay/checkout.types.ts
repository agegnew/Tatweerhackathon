import type { Row } from '../../core/database/db';
import {
  AppliedOfferSnapshot,
  lineName,
  MoneySummary,
  moneyFrom,
  PaymentMethod,
  PricedLineDto,
  RemoteFulfillmentSnapshot,
  SaleLineSnapshot,
} from '../orders/sale-snapshot';

export type CheckoutStatus = 'DRAFT' | 'OPEN' | 'PAYMENT_PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';
export type LoyaltyStatus = 'UNCLAIMED' | 'PENDING_PAYMENT' | 'PENDING_FULFILLMENT' | 'PENDING_SYNC' | 'AWARDED' | 'INELIGIBLE';

/** `checkouts.snapshot` (schemaVersion 1). Frozen at open; a DRAFT carries the latest draft quote. */
export interface CheckoutSnapshot {
  schemaVersion: 1;
  business: { id: string; nameEn: string; nameAr: string | null; regionId: string };
  branch: { id: string; name: string; timezone: string };
  money: MoneySummary;
  pricing: { rules: string; version: number; appliedOffers: AppliedOfferSnapshot[] };
  taxPolicy: { kind: string; label: string };
  allowedMethods: PaymentMethod[];
  /** Offer/reward requested on the draft, re-evaluated at open. */
  request: { offerId: string | null; rewardGrantId: string | null };
  /** Version produced by the open transition: terms are identical for every version >= openedVersion. */
  openedVersion?: number;
  /** The original stock-hold expiry granted at open (a pending payment may extend holds up to the bound). */
  holdExpiresAt?: string;
  quoteId?: string;
  /** ONLINE orders (BE-025): the chosen remote fulfillment; address/contact are ciphertext only. */
  fulfillment?: RemoteFulfillmentSnapshot;
}

/** OpenAPI Checkout. */
export interface CheckoutDto {
  id: string;
  businessId: string;
  branchId: string;
  status: CheckoutStatus;
  source: 'IN_STORE' | 'ONLINE' | 'BOX';
  lines: PricedLineDto[];
  money: MoneySummary;
  allowedMethods: PaymentMethod[];
  reservationExpiresAt?: string;
  version: number;
  paymentAttemptId?: string;
  orderIds?: string[];
  loyaltyStatus?: LoyaltyStatus;
  isSimulated: true;
}

export interface OpenedCheckoutDto {
  checkout: CheckoutDto;
  checkoutUrl: string;
  qrExpiresAt: string;
}

export interface CheckoutLinkDto {
  checkout: CheckoutDto;
  tokenExpiresAt: string;
  claimState: 'UNCLAIMED' | 'CLAIMED_BY_YOU' | 'CLAIMED_BY_OTHER';
  businessDisplayName: string;
}

export function snapshotOf(row: Row): CheckoutSnapshot {
  return (row.snapshot ?? {}) as CheckoutSnapshot;
}

export function toCheckoutLineDto(l: Row, locale: 'en' | 'ar'): PricedLineDto {
  const s = (l.snapshot ?? {}) as Partial<SaleLineSnapshot>;
  return {
    id: l.id,
    businessId: l.business_id,
    variantId: l.variant_id,
    name: typeof s.productNameEn === 'string' ? lineName({ productNameEn: s.productNameEn, productNameAr: s.productNameAr ?? null, label: s.label ?? '' }, locale) : 'Item',
    quantity: l.quantity,
    unitPriceMinor: l.unit_price_minor,
    discountMinor: l.discount_minor,
    paidAllocationMinor: l.paid_allocation_minor,
    taxIncludedMinor: l.tax_included_minor,
  };
}

export function baseCheckoutDto(row: Row, lines: Row[], locale: 'en' | 'ar', fallbackMethods: PaymentMethod[]): CheckoutDto {
  const snap = snapshotOf(row);
  const dto: CheckoutDto = {
    id: row.id,
    businessId: row.business_id,
    branchId: row.branch_id,
    status: row.status,
    source: row.source,
    lines: lines.map((l) => toCheckoutLineDto(l, locale)),
    money: snap.money ? moneyFrom(snap.money) : { ...moneyFrom({}), totalMinor: row.total_minor, subtotalMinor: row.total_minor },
    allowedMethods: snap.allowedMethods?.length ? snap.allowedMethods : fallbackMethods,
    version: row.version,
    isSimulated: true,
  };
  if (row.reservation_expires_at && row.status !== 'DRAFT') dto.reservationExpiresAt = new Date(row.reservation_expires_at).toISOString();
  return dto;
}
