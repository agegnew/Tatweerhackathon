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
  /**
   * BOX checkouts (BE-031): the campaign version whose accepted quote was reserved. A box has no single merchant: its
   * snapshot has no `business`/`branch` (readers use optional access; the lines carry each merchant).
   */
  campaign?: { id: string; versionId: string; version: number; nameEn: string; nameAr: string | null };
}

/** OpenAPI Checkout. */
export interface CheckoutDto {
  id: string;
  /** Absent for a Liwa Box (BOX): its lines belong to several merchants. */
  businessId?: string;
  branchId?: string;
  campaignId?: string;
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
  /** Display name of the selling branch, frozen in the snapshot (B1); null for a Liwa Box (no single branch). */
  branchDisplayName: string | null;
  /** Merchant views only (B1): whether a customer scanned and claimed this checkout ("Customer scanned"). */
  payer?: CheckoutPayerDto;
  isSimulated: true;
}

/** Merchant view of the payer binding: never who the payer is, only whether and when one was bound. */
export interface CheckoutPayerDto {
  bound: boolean;
  boundAt: string | null;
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
  /** The selling branch (stall) name from the frozen snapshot (B1), e.g. "Demo collection point". */
  branchDisplayName: string | null;
}

/**
 * Payee key of a checkout's provider destination (`PaymentProvider.merchantAccountFor`): the merchant of an IN_STORE /
 * ONLINE sale; for a Liwa Box (BE-031), which has no single merchant, the campaign version's simulated collection
 * account. Payment creation, webhook/recheck verification and refunds all derive the destination from the checkout
 * through this helper so they always agree. Live box collection / merchant of record stays OPEN-LIVE (D-006).
 */
export function checkoutPayeeKey(c: { business_id?: string | null; campaign_version_id?: string | null }): string {
  return c.business_id ?? `campaign-version:${c.campaign_version_id}`;
}

export function snapshotOf(row: Row): CheckoutSnapshot {
  return (row.snapshot ?? {}) as CheckoutSnapshot;
}

/** Branch (stall) name frozen in the snapshot; null when the checkout has no single branch (Liwa Box). */
export function branchDisplayNameOf(snap: Partial<CheckoutSnapshot>): string | null {
  const name = snap.branch?.name;
  return typeof name === 'string' && name.trim() ? name.slice(0, 300) : null;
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
    ...(row.business_id ? { businessId: row.business_id } : {}),
    ...(row.branch_id ? { branchId: row.branch_id } : {}),
    ...(snap.campaign?.id ? { campaignId: snap.campaign.id } : {}),
    status: row.status,
    source: row.source,
    lines: lines.map((l) => toCheckoutLineDto(l, locale)),
    money: snap.money ? moneyFrom(snap.money) : { ...moneyFrom({}), totalMinor: row.total_minor, subtotalMinor: row.total_minor },
    allowedMethods: snap.allowedMethods?.length ? snap.allowedMethods : fallbackMethods,
    version: row.version,
    branchDisplayName: branchDisplayNameOf(snap),
    isSimulated: true,
  };
  if (row.reservation_expires_at && row.status !== 'DRAFT') dto.reservationExpiresAt = new Date(row.reservation_expires_at).toISOString();
  return dto;
}
