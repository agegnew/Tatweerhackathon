/**
 * Shared sale snapshot shapes (BR-004, 11-DATABASE-DESIGN §5). A line snapshot is frozen into
 * `checkout_lines.snapshot` when a checkout opens and copied verbatim into `order_lines.snapshot` when it is paid,
 * so receipts never change when the catalog changes. Money is integer AED fils (BR-002).
 */

export type PaymentMethod = 'CASH' | 'EXTERNAL_CARD' | 'PROVIDER_CARD' | 'APPLE_PAY' | 'GOOGLE_PAY' | 'DEMO_WALLET';
export type Assurance = 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED';
export type SaleChannel = 'IN_STORE' | 'ONLINE' | 'BOX';

/** Largest monetary value accepted anywhere in the API (OpenAPI `maximum: 9000000000000`). */
export const MAX_MINOR = 9_000_000_000_000;

export interface MoneySummary {
  currency: 'AED';
  subtotalMinor: number;
  discountMinor: number;
  deliveryMinor: number;
  feeMinor: number;
  taxIncludedMinor: number;
  totalMinor: number;
}

export interface AppliedOfferSnapshot {
  offerId: string;
  offerVersionId: string;
  discountMinor: number;
}

/**
 * Remote fulfillment chosen for an ONLINE order (BE-025), frozen at the order intent and handed to the order at
 * finalization. Address/contact are `CryptoService.encrypt` ciphertext (base64) — never plaintext in snapshots.
 */
export interface RemoteFulfillmentSnapshot {
  mode: 'PICKUP' | 'MERCHANT_DELIVERY';
  addressCiphertext: string | null;
  contactCiphertext: string | null;
}

export interface SaleLineSnapshot {
  schemaVersion: 1;
  variantId: string;
  productId: string;
  sku: string;
  label: string;
  productNameEn: string;
  productNameAr: string | null;
  unit: string;
  taxCode: string | null;
  variantVersion: number;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  paidAllocationMinor: number;
  taxIncludedMinor: number;
  appliedOffer: AppliedOfferSnapshot | null;
}

/** OpenAPI PricedLine. */
export interface PricedLineDto {
  id: string;
  businessId: string;
  variantId: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  paidAllocationMinor: number;
  taxIncludedMinor: number;
}

/** Display name of a frozen line in the viewer's locale (falls back to English). */
export function lineName(s: Pick<SaleLineSnapshot, 'productNameEn' | 'productNameAr' | 'label'>, locale: 'en' | 'ar' = 'en'): string {
  const product = locale === 'ar' && s.productNameAr ? s.productNameAr : s.productNameEn;
  const name = s.label ? `${product} — ${s.label}` : product;
  return name.slice(0, 500);
}

export function emptyMoney(): MoneySummary {
  return { currency: 'AED', subtotalMinor: 0, discountMinor: 0, deliveryMinor: 0, feeMinor: 0, taxIncludedMinor: 0, totalMinor: 0 };
}

/** Accepts only well-formed money summaries read back from a JSONB snapshot. */
export function moneyFrom(raw: unknown): MoneySummary {
  const m = (raw ?? {}) as Partial<Record<keyof MoneySummary, unknown>>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);
  return {
    currency: 'AED',
    subtotalMinor: n(m.subtotalMinor),
    discountMinor: n(m.discountMinor),
    deliveryMinor: n(m.deliveryMinor),
    feeMinor: n(m.feeMinor),
    taxIncludedMinor: n(m.taxIncludedMinor),
    totalMinor: n(m.totalMinor),
  };
}
