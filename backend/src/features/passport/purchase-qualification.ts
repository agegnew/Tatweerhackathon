import { Db } from '../../core/database/db';
import { Assurance, PurchaseRule } from './program-policy';

/**
 * Current database facts about one merchant order, used to decide purchase-stamp qualification.
 *
 * MODULE BOUNDARY NOTE (guide §3 rule 2): `orders`, `order_lines`, `payment_attempts`, `refunds` and
 * `refund_lines` are owned by the orders/payments features. The passport feature reads them here with
 * READ-ONLY queries, only to evaluate eligibility at outbox-processing time. Event payloads are treated as
 * hints; these facts are authoritative, so redelivered, duplicated or reordered events converge on the same
 * result. The passport feature never writes those tables.
 */
export interface OrderFacts {
  orderId: string;
  businessId: string;
  regionId: string;
  customerUserId: string | null;
  status: string;
  channel: 'IN_STORE' | 'ONLINE' | 'BOX';
  assurance: Assurance;
  completedAt: string | null;
  /** An applied payment attempt with authoritative success (possibly later refunded) exists for the checkout. */
  paymentApplied: boolean;
  lines: Array<{ id: string; paidMinor: number; taxIncludedMinor: number; refundedMinor: number }>;
  /** Confirmed refund amount not allocated to any refund line (defensive; never inflates eligibility). */
  unallocatedRefundedMinor: number;
}

export type IneligibleReason = 'NOT_COMPLETED' | 'UNCLAIMED' | 'PAYMENT_NOT_APPLIED' | 'ASSURANCE_NOT_ALLOWED' | 'BELOW_MINIMUM';

export interface Qualification {
  qualifies: boolean;
  netEligibleMerchandiseMinor: number;
  reasons: IneligibleReason[];
}

export async function loadOrderFacts(db: Db, orderId: string): Promise<OrderFacts | null> {
  const o = await db.maybeOne(
    `SELECT o.id, o.business_id, b.region_id, o.customer_user_id, o.status, o.channel, o.assurance, o.completed_at,
            EXISTS (SELECT 1 FROM payment_attempts pa
                     WHERE pa.checkout_id = o.checkout_id AND pa.applied_to_checkout
                       AND pa.status IN ('SUCCEEDED','REFUND_PENDING','PARTIALLY_REFUNDED','REFUNDED')) AS payment_applied
       FROM orders o JOIN businesses b ON b.id = o.business_id
      WHERE o.id = $1`,
    [orderId],
  );
  if (!o) return null;
  const lines = await db.query(
    `SELECT ol.id, ol.paid_minor, ol.tax_included_minor,
            COALESCE((SELECT sum(rl.amount_minor) FROM refund_lines rl JOIN refunds r ON r.id = rl.refund_id
                       WHERE rl.order_line_id = ol.id AND rl.kind = 'MERCHANDISE'
                         AND r.order_id = ol.order_id AND r.status = 'SUCCEEDED'), 0)::bigint AS refunded_minor
       FROM order_lines ol WHERE ol.order_id = $1 ORDER BY ol.id`,
    [orderId],
  );
  const unallocated = await db.one<{ n: number }>(
    `SELECT COALESCE(sum(GREATEST(r.amount_minor - COALESCE((SELECT sum(rl.amount_minor) FROM refund_lines rl
                                                              WHERE rl.refund_id = r.id), 0), 0)), 0)::bigint AS n
       FROM refunds r WHERE r.order_id = $1 AND r.status = 'SUCCEEDED'`,
    [orderId],
  );
  return {
    orderId: o.id,
    businessId: o.business_id,
    regionId: o.region_id,
    customerUserId: o.customer_user_id,
    status: o.status,
    channel: o.channel,
    assurance: o.assurance,
    completedAt: o.completed_at ? new Date(o.completed_at).toISOString() : null,
    paymentApplied: !!o.payment_applied,
    lines: lines.map((l) => ({ id: l.id, paidMinor: l.paid_minor, taxIncludedMinor: l.tax_included_minor, refundedMinor: l.refunded_minor })),
    unallocatedRefundedMinor: unallocated.n,
  };
}

/**
 * Eligible merchandise after line discounts (lines carry the paid allocation) and confirmed refunds, with the
 * program's tax treatment. Delivery and fees live on the order, not on lines, so they never count (BR-028).
 * Integer fils only; included tax is removed pro rata with BigInt arithmetic, rounding the tax down.
 */
export function netEligibleMerchandiseMinor(facts: Pick<OrderFacts, 'lines' | 'unallocatedRefundedMinor'>, rule: PurchaseRule): number {
  let net = 0;
  for (const line of facts.lines) {
    const remaining = Math.max(0, line.paidMinor - line.refundedMinor);
    let eligible = remaining;
    if (rule.taxTreatment === 'EXCLUDE_TAX' && line.paidMinor > 0 && line.taxIncludedMinor > 0) {
      const tax = Number((BigInt(line.taxIncludedMinor) * BigInt(remaining)) / BigInt(line.paidMinor));
      eligible = Math.max(0, remaining - tax);
    }
    net += eligible;
  }
  return Math.max(0, net - Math.max(0, facts.unallocatedRefundedMinor));
}

/** Full purchase eligibility (07-PASSPORT §3) against a rule; uniqueness is enforced separately by the database. */
export function evaluatePurchase(facts: OrderFacts, rule: PurchaseRule): Qualification {
  const reasons: IneligibleReason[] = [];
  if (facts.status !== 'COMPLETED') reasons.push('NOT_COMPLETED');
  if (!facts.customerUserId) reasons.push('UNCLAIMED');
  if (!facts.paymentApplied) reasons.push('PAYMENT_NOT_APPLIED');
  if (!rule.allowedAssurance.includes(facts.assurance)) reasons.push('ASSURANCE_NOT_ALLOWED');
  const net = netEligibleMerchandiseMinor(facts, rule);
  if (net < rule.minimumNetMerchandiseMinor) reasons.push('BELOW_MINIMUM');
  return { qualifies: reasons.length === 0, netEligibleMerchandiseMinor: net, reasons };
}
