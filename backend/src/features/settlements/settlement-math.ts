import type { FinancialStatus, OrderStatus } from '../orders/orders.types';

/**
 * Settlement statement arithmetic (BE-032, 08 §5 and §9, BR-037, T-040). Pure functions over facts that the service
 * loads under its locks. Money is integer AED fils; products of two amounts use BigInt so nothing is rounded by
 * floating point.
 *
 * The merchant's payable is the agreed per-item payout of each line (accepted campaign terms), never a share of the
 * box price and never an equal split. Buyer refunds are allocated separately (BE-020); this module only derives how a
 * confirmed buyer refund changes the agreed payout of the refunded line.
 */

export const SETTLEMENT_STATUSES = ['PENDING', 'ELIGIBLE', 'SIMULATED_PAID', 'HELD', 'REVERSED'] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

/** Why a settlement cannot be released (in this order of precedence when several apply). */
export type SettlementHold = 'REFUND_OPEN' | 'DISPUTED' | 'ORDER_CANCELLED' | 'FUNDING_SHORTFALL' | 'RECONCILIATION_MISMATCH';

/** Name of the refund rule below; frozen into every allocation's terms snapshot. */
export const REFUND_POLICY = 'liwa.settlement.refund-policy/1';
/** Platform fee rule: zero until D-006 approves a fee schedule. */
export const FEE_POLICY = 'liwa.settlement.fee-policy/demo-zero';

/** One child-order line of a settlement: buyer allocation and agreed payout (both frozen at payment). */
export interface PayoutLine {
  orderLineId: string;
  quantity: number;
  /** Buyer allocation of the box price paid for this line (refund basis, BE-020). */
  paidMinor: number;
  payoutPerUnitMinor: number;
  /** payoutPerUnitMinor x quantity. */
  payoutMinor: number;
}

/** A confirmed (SUCCEEDED) refund line of the child order. */
export interface RefundLineFact {
  refundLineId: string;
  refundId: string;
  orderLineId: string | null;
  kind: 'MERCHANDISE' | 'DELIVERY' | 'FEE';
  /** Units returned / not delivered; null for a money-only compensation. */
  quantity: number | null;
  amountMinor: number;
}

export type ReversalBasis = 'UNITS' | 'PRO_RATA' | 'LINE_COMPLETED';

export interface PlannedReversal {
  refundLineId: string;
  refundId: string;
  orderLineId: string;
  /** Positive amount removed from the payable (posted as a negative adjustment). */
  reversalMinor: number;
  basis: ReversalBasis;
}

const big = (n: number) => BigInt(Math.trunc(n));

/** floor(a x b / c) in integers; 0 when c <= 0. */
function mulDivFloor(a: number, b: number, c: number): number {
  if (c <= 0 || a <= 0 || b <= 0) return 0;
  return Number((big(a) * big(b)) / big(c));
}

/**
 * Reversals of the agreed payout caused by confirmed refund lines that are not posted yet (`posted`: refund line id →
 * reversal already posted). Per order line with Q units, buyer allocation A, payout per unit P and line payout L = P x Q:
 *
 *  - a refund line returning u units reverses at least P x u (the per-item agreement);
 *  - a money-only refund of m fils reverses floor(L x m / A): the same fraction of the line payout as the fraction of
 *    the buyer allocation refunded (rounded down);
 *  - the refund line after which the line is fully refunded (money = A or units = Q) reverses the exact remainder, so
 *    the reversals of a fully refunded line add up to L to the fil, whatever the order of arrival;
 *  - a line never reverses more than L. Delivery/fee refunds and lines outside the settlement change nothing.
 *
 * `refundLines` must be in a stable order (confirmed time, refund id, line id). Facts of already posted lines count
 * first, so a refund that commits late but sorts earlier still converges to the exact total.
 */
export function planRefundReversals(
  lines: readonly PayoutLine[],
  refundLines: readonly RefundLineFact[],
  posted: ReadonlyMap<string, number>,
): PlannedReversal[] {
  const out: PlannedReversal[] = [];
  for (const l of lines) {
    const own = refundLines.filter((r) => r.kind === 'MERCHANDISE' && r.orderLineId === l.orderLineId);
    let reversed = 0;
    let units = 0;
    let money = 0;
    for (const r of own) {
      if (!posted.has(r.refundLineId)) continue;
      reversed += posted.get(r.refundLineId)!;
      units += r.quantity ?? 0;
      money += r.amountMinor;
    }
    for (const r of own) {
      if (posted.has(r.refundLineId)) continue;
      units += r.quantity ?? 0;
      money += r.amountMinor;
      const byUnits = (r.quantity ?? 0) * l.payoutPerUnitMinor;
      const byMoney = mulDivFloor(l.payoutMinor, r.amountMinor, l.paidMinor);
      const completing = units >= l.quantity || (l.paidMinor > 0 && money >= l.paidMinor);
      const target = completing ? l.payoutMinor : Math.min(l.payoutMinor, reversed + Math.max(byUnits, byMoney));
      const delta = target - reversed;
      if (delta <= 0) continue;
      out.push({
        refundLineId: r.refundLineId,
        refundId: r.refundId,
        orderLineId: l.orderLineId,
        reversalMinor: delta,
        basis: completing ? 'LINE_COMPLETED' : byUnits >= byMoney ? 'UNITS' : 'PRO_RATA',
      });
      reversed = target;
    }
  }
  return out;
}

/** Accepted campaign terms of one line (campaign_products + the merchant's participation). */
export interface AcceptedLineTerms {
  campaignVersionId: string;
  businessId: string;
  payoutPerUnitMinor: number;
  /** The participation carries acceptance evidence (accepted at + terms hash; ACCEPTED or later WITHDRAWN). */
  accepted: boolean;
}

export interface LineToReconcile {
  orderLineId: string;
  quantity: number;
  paidMinor: number;
  /** order_lines.merchant_payout_minor frozen at payment (BE-031). */
  frozenPayoutMinor: number | null;
  /** payoutPerUnitMinor of the child order's frozen box terms. */
  snapshotPayoutPerUnitMinor: number | null;
  terms: AcceptedLineTerms | null;
}

export interface ReconciliationIssue {
  orderLineId?: string;
  code:
    | 'ACCEPTED_TERMS_MISSING'
    | 'NOT_ACCEPTED'
    | 'OTHER_CAMPAIGN_VERSION'
    | 'OTHER_BUSINESS'
    | 'FROZEN_PAYOUT_MISMATCH'
    | 'FUNDING_MISMATCH';
  expectedMinor?: number;
  actualMinor?: number | null;
}

/**
 * Payable lines of one child order, checked against the immutable accepted terms: each line's payout is the accepted
 * payout per unit x quantity. The frozen order-line payout and the child's box terms must agree with it; when the
 * accepted terms cannot be found the frozen payout is used and the line is reported (the settlement is then held).
 */
export function reconcilePayoutLines(input: { businessId: string; campaignVersionId: string; lines: readonly LineToReconcile[] }): {
  lines: PayoutLine[];
  payableMinor: number;
  issues: ReconciliationIssue[];
} {
  const issues: ReconciliationIssue[] = [];
  const lines = input.lines.map((l) => {
    const t = l.terms;
    let perUnit: number;
    if (!t) {
      issues.push({ orderLineId: l.orderLineId, code: 'ACCEPTED_TERMS_MISSING' });
      perUnit = l.snapshotPayoutPerUnitMinor ?? Math.floor((l.frozenPayoutMinor ?? 0) / Math.max(1, l.quantity));
    } else {
      perUnit = t.payoutPerUnitMinor;
      if (!t.accepted) issues.push({ orderLineId: l.orderLineId, code: 'NOT_ACCEPTED' });
      else if (t.campaignVersionId !== input.campaignVersionId) issues.push({ orderLineId: l.orderLineId, code: 'OTHER_CAMPAIGN_VERSION' });
      else if (t.businessId !== input.businessId) issues.push({ orderLineId: l.orderLineId, code: 'OTHER_BUSINESS' });
    }
    const payoutMinor = !t && l.frozenPayoutMinor !== null ? l.frozenPayoutMinor : perUnit * l.quantity;
    if (t && (l.frozenPayoutMinor !== payoutMinor || (l.snapshotPayoutPerUnitMinor !== null && l.snapshotPayoutPerUnitMinor !== perUnit))) {
      issues.push({ orderLineId: l.orderLineId, code: 'FROZEN_PAYOUT_MISMATCH', expectedMinor: payoutMinor, actualMinor: l.frozenPayoutMinor });
    }
    return { orderLineId: l.orderLineId, quantity: l.quantity, paidMinor: l.paidMinor, payoutPerUnitMinor: perUnit, payoutMinor };
  });
  return { lines, payableMinor: lines.reduce((s, l) => s + l.payoutMinor, 0), issues };
}

/**
 * Part of a box's payables not covered by the money it retains: the buyer's merchandise payment net of merchandise
 * refunds plus the sponsor subsidy. A positive value means a sponsor contribution the payouts rely on is missing.
 */
export function fundingShortfallMinor(f: { payablesMinor: number; merchandiseMinor: number; refundedMerchandiseMinor: number; subsidyMinor: number }): number {
  return Math.max(0, f.payablesMinor - (f.merchandiseMinor - f.refundedMerchandiseMinor + f.subsidyMinor));
}

export interface StatusFacts {
  /** amount + adjustments. */
  netMinor: number;
  released: boolean;
  orderStatus: OrderStatus;
  financialStatus: FinancialStatus;
  /** REQUESTED/PENDING refunds of the child order. */
  openRefunds: number;
  fundingShortfallMinor: number;
  /** Reconciliation issues recorded with the statement (terms or funding mismatch). */
  termsIssues: number;
}

/**
 * Settlement status from facts (the same function serves reads, consumers and the release check):
 * nothing payable → REVERSED; released → SIMULATED_PAID; any hold → HELD; completed child → ELIGIBLE; else PENDING.
 */
export function settlementStatus(f: StatusFacts): { status: SettlementStatus; holds: SettlementHold[] } {
  if (f.netMinor <= 0) return { status: 'REVERSED', holds: [] };
  if (f.released) return { status: 'SIMULATED_PAID', holds: [] };
  const holds: SettlementHold[] = [];
  if (f.openRefunds > 0 || f.financialStatus === 'REFUND_PENDING') holds.push('REFUND_OPEN');
  if (f.financialStatus === 'DISPUTED') holds.push('DISPUTED');
  if (f.orderStatus === 'CANCELLED') holds.push('ORDER_CANCELLED');
  if (f.fundingShortfallMinor > 0) holds.push('FUNDING_SHORTFALL');
  if (f.termsIssues > 0) holds.push('RECONCILIATION_MISMATCH');
  if (holds.length) return { status: 'HELD', holds };
  return { status: f.orderStatus === 'COMPLETED' ? 'ELIGIBLE' : 'PENDING', holds: [] };
}
