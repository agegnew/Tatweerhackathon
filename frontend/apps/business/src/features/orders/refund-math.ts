// Display-only helpers for the refund sheet (biz-sell §2.4). The server decides every limit: these only prefill the
// fields and show "Up to AED X can still be refunded"; a 409 REFUND_* answer with details always wins.

export interface RefundSummaryItem {
  amountMinor: number;
  status: string;
}

/** Statuses that hold refundable capacity: requested and pending are not money returned yet, but they are reserved. */
const HOLDING = new Set(['REQUESTED', 'PENDING', 'SUCCEEDED']);

/** Share of a line's paid amount for `q` of its `quantity` units (full line when q ≥ quantity). Integer fils. */
export function shareFor(paidAllocationMinor: number, quantity: number, q: number): number {
  if (quantity <= 0 || q <= 0) return 0;
  if (q >= quantity) return paidAllocationMinor;
  return Math.round((paidAllocationMinor * q) / quantity);
}

/** Total already refunded or reserved by a refund in flight. */
export function refundedOrHeld(refunds: readonly RefundSummaryItem[]): number {
  return refunds.reduce((sum, r) => (HOLDING.has(r.status) ? sum + r.amountMinor : sum), 0);
}

/** Order-level amount that can still be refunded (never negative). Prefer the server's figure when it sends one. */
export function remainingRefundable(totalMinor: number, refunds: readonly RefundSummaryItem[], serverRefundableMinor?: number | null): number {
  if (typeof serverRefundableMinor === 'number' && Number.isFinite(serverRefundableMinor)) return Math.max(0, serverRefundableMinor);
  return Math.max(0, totalMinor - refundedOrHeld(refunds));
}

/** True while a refund is waiting for money to move (provider or the shop's cash/terminal return). */
export const isRefundOpen = (status: string) => status === 'REQUESTED' || status === 'PENDING';
