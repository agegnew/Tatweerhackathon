// One state for the sale monitor from what the API returned (biz-sell §4.3). Never infers PAID from local state:
// the checkout, attempt and order come only from GETs (or the confirm response). Pure, unit-tested.
import type { Checkout, Order, PaymentAttempt } from '@liwa/api-client';

export type SaleState =
  | 'LOADING'
  | 'DRAFT'
  | 'WAITING_SCAN'
  | 'QR_EXPIRED'
  | 'CUSTOMER_REVIEWING'
  | 'MANUAL_PENDING'
  | 'PROVIDER_PENDING'
  | 'RECONCILIATION'
  | 'PAID_HANDOVER'
  | 'DONE'
  | 'CANCELLED'
  | 'EXPIRED';

export interface LocalSale {
  /** Version right after open on this device (unknown on another device). */
  openedVersion?: number;
  qrExpiresAt?: string;
}

type CheckoutLike = Pick<Checkout, 'status' | 'version' | 'paymentAttemptId'> & {
  /** Backend addition B1 (not live yet): an explicit "a customer scanned it" flag. */
  payer?: { bound?: boolean } | null;
};

export const MANUAL_METHODS: ReadonlySet<string> = new Set(['CASH', 'EXTERNAL_CARD']);

/** A customer has claimed (scanned and confirmed) the code. */
export function isClaimed(c: CheckoutLike, local: LocalSale): boolean {
  if (c.payer?.bound) return true;
  if (c.paymentAttemptId) return true;
  return local.openedVersion !== undefined && c.version > local.openedVersion;
}

export function deriveSaleState(
  c: CheckoutLike | null | undefined,
  attempt: Pick<PaymentAttempt, 'id' | 'method' | 'actionRequired'> | null | undefined,
  order: Pick<Order, 'status'> | null | undefined,
  local: LocalSale,
  now: number,
): SaleState {
  if (!c) return 'LOADING';
  switch (c.status) {
    case 'DRAFT':
      return 'DRAFT';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'PAID':
      if (!order) return 'LOADING';
      return order.status === 'COMPLETED' || order.status === 'CANCELLED' ? 'DONE' : 'PAID_HANDOVER';
    case 'PAYMENT_PENDING': {
      // The attempt of this checkout (not a stale one): until it loads, stay neutral rather than guess.
      const a = attempt && attempt.id === c.paymentAttemptId ? attempt : null;
      if (!a) return c.paymentAttemptId ? 'LOADING' : 'PROVIDER_PENDING';
      if (a.actionRequired === 'RECONCILIATION') return 'RECONCILIATION';
      return MANUAL_METHODS.has(a.method) ? 'MANUAL_PENDING' : 'PROVIDER_PENDING';
    }
    case 'OPEN': {
      if (isClaimed(c, local)) return 'CUSTOMER_REVIEWING';
      if (local.qrExpiresAt && now >= Date.parse(local.qrExpiresAt)) return 'QR_EXPIRED';
      return 'WAITING_SCAN';
    }
    default:
      return 'LOADING';
  }
}

/** States in which the monitor keeps polling the checkout. */
export const LIVE_STATES: ReadonlySet<SaleState> = new Set([
  'LOADING',
  'WAITING_SCAN',
  'QR_EXPIRED',
  'CUSTOMER_REVIEWING',
  'MANUAL_PENDING',
  'PROVIDER_PENDING',
  'RECONCILIATION',
]);

/** Poll interval: 2 s, then 5 s after three minutes on the same sale. */
export function pollInterval(elapsedMs: number): number {
  return elapsedMs > 180_000 ? 5000 : 2000;
}
