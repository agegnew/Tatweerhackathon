import { Client } from 'pg';

export interface ReconciliationCheck {
  name: string;
  /** invariant = must be 0 before external effects resume; attention = operator follow-up, not a blocker. */
  severity: 'invariant' | 'attention';
  description: string;
  count: number;
}

export interface ReconciliationReport {
  ok: boolean;
  generatedAt: string;
  totals: Record<string, number>;
  checks: ReconciliationCheck[];
}

const CHECKS: Array<Omit<ReconciliationCheck, 'count'> & { sql: string }> = [
  {
    name: 'order_total_composition',
    severity: 'invariant',
    description: 'orders whose total differs from merchandise + delivery + fee',
    sql: `SELECT count(*) FROM orders WHERE total_minor <> merchandise_minor + delivery_minor + fee_minor`,
  },
  {
    name: 'order_lines_sum',
    severity: 'invariant',
    description: 'orders whose line payments do not sum to the merchandise amount',
    sql: `SELECT count(*) FROM orders o WHERE o.merchandise_minor <> COALESCE((SELECT sum(paid_minor) FROM order_lines l WHERE l.order_id = o.id), 0)`,
  },
  {
    name: 'order_payment_allocation',
    severity: 'invariant',
    description: 'orders whose payment allocations do not cover the order total exactly',
    sql: `SELECT count(*) FROM orders o WHERE o.total_minor <> COALESCE((SELECT sum(amount_minor) FROM order_payment_allocations a WHERE a.order_id = o.id), 0)`,
  },
  {
    name: 'paid_checkout_applied_attempt',
    severity: 'invariant',
    description: 'PAID checkouts without exactly one applied payment attempt',
    sql: `SELECT count(*) FROM checkouts c WHERE c.status = 'PAID'
            AND (SELECT count(*) FROM payment_attempts p WHERE p.checkout_id = c.id AND p.applied_to_checkout) <> 1`,
  },
  {
    name: 'refunds_within_order_total',
    severity: 'invariant',
    description: 'orders refunded (succeeded + in flight) beyond their total',
    sql: `SELECT count(*) FROM orders o WHERE o.total_minor < COALESCE((SELECT sum(amount_minor) FROM refunds r
            WHERE r.order_id = o.id AND r.status IN ('REQUESTED','PENDING','SUCCEEDED')), 0)`,
  },
  {
    name: 'duplicate_purchase_stamps',
    severity: 'invariant',
    description: 'more than one active purchase stamp for the same program and order',
    sql: `SELECT count(*) FROM (SELECT program_id, order_id FROM stamps WHERE order_id IS NOT NULL AND status = 'ACTIVE'
            GROUP BY program_id, order_id HAVING count(*) > 1) d`,
  },
  {
    name: 'inventory_bounds',
    severity: 'invariant',
    description: 'inventory balances outside 0 <= reserved <= on_hand',
    sql: `SELECT count(*) FROM inventory_balances WHERE reserved < 0 OR on_hand < 0 OR reserved > on_hand`,
  },
  {
    name: 'inventory_reserved_matches_holds',
    severity: 'invariant',
    description: 'inventory balances whose reserved quantity differs from their HELD reservations',
    sql: `SELECT count(*) FROM inventory_balances b WHERE b.reserved <> COALESCE((SELECT sum(quantity) FROM inventory_reservations r
            WHERE r.inventory_id = b.id AND r.status = 'HELD'), 0)`,
  },
  {
    name: 'demo_wallet_negative_balance',
    severity: 'invariant',
    description: 'demo wallet USER/MERCHANT accounts with a negative simulated balance',
    sql: `SELECT count(*) FROM demo_wallet_accounts a WHERE a.kind <> 'DEMO_ISSUER'
            AND COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers t WHERE t.credit_account_id = a.id), 0)
              < COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers t WHERE t.debit_account_id = a.id), 0)`,
  },
  {
    name: 'demo_wallet_reversals_within_payment',
    severity: 'invariant',
    description: 'demo wallet payment transfers reversed (refunded) beyond their amount',
    sql: `SELECT count(*) FROM demo_wallet_transfers f WHERE f.reversal_of IS NULL
            AND f.amount_minor < COALESCE((SELECT sum(r.amount_minor) FROM demo_wallet_transfers r WHERE r.reversal_of = f.id), 0)`,
  },
  {
    name: 'demo_wallet_payment_transfer',
    severity: 'invariant',
    description: 'captured demo wallet payment attempts without exactly one matching wallet transfer',
    sql: `SELECT count(*) FROM payment_attempts pa WHERE pa.provider = 'demo-wallet'
            AND pa.status IN ('SUCCEEDED','REFUND_PENDING','PARTIALLY_REFUNDED','REFUNDED')
            AND (SELECT count(*) FROM demo_wallet_transfers t
                  WHERE t.payment_attempt_id = pa.id AND t.reversal_of IS NULL AND t.amount_minor = pa.amount_minor) <> 1`,
  },
  {
    name: 'demo_wallet_refund_transfer',
    severity: 'invariant',
    description: 'succeeded demo wallet refunds without a wallet reversal of the same amount',
    sql: `SELECT count(*) FROM refunds r JOIN payment_attempts pa ON pa.id = r.payment_attempt_id
           WHERE pa.provider = 'demo-wallet' AND r.status = 'SUCCEEDED'
             AND NOT EXISTS (SELECT 1 FROM demo_wallet_transfers t WHERE t.refund_id = r.id AND t.amount_minor = r.amount_minor)`,
  },
  {
    name: 'outbox_dead_letter',
    severity: 'attention',
    description: 'outbox events in dead letter (reprocess individually after fixing the cause)',
    sql: `SELECT count(*) FROM outbox_events WHERE status = 'DEAD_LETTER'`,
  },
  {
    name: 'outbox_pending',
    severity: 'attention',
    description: 'outbox events still pending (will be dispatched when external effects resume)',
    sql: `SELECT count(*) FROM outbox_events WHERE status = 'PENDING'`,
  },
  {
    name: 'payments_unresolved',
    severity: 'attention',
    description: 'provider payment attempts CREATED/PENDING (check provider truth before resuming)',
    sql: `SELECT count(*) FROM payment_attempts WHERE status IN ('CREATED','PENDING') AND provider <> 'manual'`,
  },
  {
    name: 'reconciliation_cases_open',
    severity: 'attention',
    description: 'payment reconciliation cases awaiting an operator',
    sql: `SELECT count(*) FROM reconciliation_cases WHERE status <> 'RESOLVED'`,
  },
  {
    name: 'refunds_in_flight',
    severity: 'attention',
    description: 'refunds REQUESTED/PENDING with the provider',
    sql: `SELECT count(*) FROM refunds WHERE status IN ('REQUESTED','PENDING')`,
  },
  // Liwa Box (BE-031): campaign counters must equal the box reservation ledger, and parents their children.
  {
    name: 'box_capacity_matches_reservations',
    severity: 'invariant',
    description: 'campaign capacities whose reserved/sold boxes differ from HELD/SOLD box reservations',
    sql: `SELECT count(*) FROM campaign_capacity cc
           WHERE cc.reserved_boxes <> (SELECT count(*) FROM box_reservations r WHERE r.campaign_version_id = cc.campaign_version_id AND r.status = 'HELD')
              OR cc.sold_boxes <> (SELECT count(*) FROM box_reservations r WHERE r.campaign_version_id = cc.campaign_version_id AND r.status = 'SOLD')`,
  },
  {
    name: 'box_products_match_reservations',
    severity: 'invariant',
    description: 'campaign products whose reserved/sold quantities differ from HELD/SOLD box lines',
    sql: `SELECT count(*) FROM campaign_products cp
           WHERE cp.reserved_quantity <> COALESCE((SELECT sum(l.quantity) FROM checkout_lines l JOIN box_reservations r ON r.checkout_id = l.checkout_id
                                                    WHERE l.campaign_product_id = cp.id AND r.status = 'HELD'), 0)
              OR cp.sold_quantity <> COALESCE((SELECT sum(l.quantity) FROM checkout_lines l JOIN box_reservations r ON r.checkout_id = l.checkout_id
                                                WHERE l.campaign_product_id = cp.id AND r.status = 'SOLD'), 0)`,
  },
  {
    name: 'box_funding_matches_reservations',
    severity: 'invariant',
    description: 'sponsor commitments whose reserved/consumed amounts differ from HELD/SOLD box funding',
    sql: `SELECT count(*) FROM campaign_funding cf
           WHERE cf.reserved_minor <> COALESCE((SELECT sum(bf.amount_minor) FROM box_reservation_funding bf JOIN box_reservations r ON r.checkout_id = bf.checkout_id
                                                 WHERE bf.campaign_funding_id = cf.id AND r.status = 'HELD'), 0)
              OR cf.consumed_minor <> COALESCE((SELECT sum(bf.amount_minor) FROM box_reservation_funding bf JOIN box_reservations r ON r.checkout_id = bf.checkout_id
                                                 WHERE bf.campaign_funding_id = cf.id AND r.status = 'SOLD'), 0)`,
  },
  {
    name: 'order_group_children_sum',
    severity: 'invariant',
    description: 'order groups whose merchant child orders do not sum to the box merchandise amount',
    sql: `SELECT count(*) FROM order_groups g
           WHERE g.merchandise_minor <> COALESCE((SELECT sum(o.merchandise_minor) FROM orders o WHERE o.order_group_id = g.id), 0)`,
  },
];

/**
 * Read-only reconciliation of money, stock, stamps and the outbox (16-DEPLOYMENT §7, T-046). Run against a restored
 * database BEFORE external effects resume: invariants must be zero; attention items are listed for the operator.
 * Uses its own read-only transaction; never writes.
 */
export async function buildReconciliationReport(databaseUrl: string): Promise<ReconciliationReport> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const checks: ReconciliationCheck[] = [];
    for (const c of CHECKS) {
      const { rows } = await client.query<{ count: string }>(c.sql);
      checks.push({ name: c.name, severity: c.severity, description: c.description, count: Number(rows[0].count) });
    }
    const { rows } = await client.query(`SELECT
        (SELECT count(*) FROM users)::int AS users,
        (SELECT count(*) FROM businesses)::int AS businesses,
        (SELECT count(*) FROM orders)::int AS orders,
        (SELECT COALESCE(sum(total_minor), 0) FROM orders)::bigint AS order_total_minor,
        (SELECT count(*) FROM payment_attempts WHERE status = 'SUCCEEDED')::int AS payments_succeeded,
        (SELECT count(*) FROM refunds WHERE status = 'SUCCEEDED')::int AS refunds_succeeded,
        (SELECT count(*) FROM stamps WHERE status = 'ACTIVE')::int AS stamps_active,
        (SELECT count(*) FROM reward_grants)::int AS reward_grants,
        (SELECT count(*) FROM inventory_movements)::int AS inventory_movements,
        (SELECT count(*) FROM audit_events)::int AS audit_events`);
    await client.query('COMMIT');
    const totals = Object.fromEntries(Object.entries(rows[0]).map(([k, v]) => [k, Number(v)]));
    return {
      ok: checks.every((c) => c.severity !== 'invariant' || c.count === 0),
      generatedAt: new Date().toISOString(),
      totals,
      checks,
    };
  } finally {
    await client.end();
  }
}
