import { randomBytes, randomUUID } from 'node:crypto';
import { Db } from '../../../src/core/database/db';
import { OutboxService } from '../../../src/core/messaging/outbox.service';
import type { TestApp } from '../harness';
import { createProduct } from './catalog';
import { createMerchantWorld } from './identity';

/**
 * Direct-SQL sale-loop fixtures (synthetic data only) until the checkout/payment/orders features exist.
 * Rows follow the reference schema: checkouts -> checkout_lines -> payment_attempts (applied) -> orders ->
 * order_lines -> order_payment_allocations, plus receipt_claims for guests and refunds/refund_lines.
 * State changes and their outbox events (guide §4 payloads) commit together in `t.db.transaction`.
 */

export type Assurance = 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED';
export type OrderStatus = 'CONFIRMED' | 'PREPARING' | 'READY' | 'SHIPPED' | 'COMPLETED' | 'CANCELLED';

export interface SaleWorld {
  regionId: string;
  businessId: string;
  branchId: string;
  owner: { id: string; phone: string };
  variantId: string;
}

export interface LineSpec {
  unitPriceMinor: number;
  quantity?: number;
  discountMinor?: number;
  taxIncludedMinor?: number;
}

export interface CreatedOrder {
  orderId: string;
  checkoutId: string;
  paymentAttemptId: string;
  lineIds: string[];
  guestSessionId: string | null;
  merchandiseMinor: number;
  totalMinor: number;
}

const outboxOf = (t: TestApp) => t.app.get(OutboxService);

/** A verified merchant (own region) with one product variant. */
export async function createSaleWorld(t: TestApp, opts: { regionId?: string } = {}): Promise<SaleWorld> {
  const w = await createMerchantWorld(t.db, { regionId: opts.regionId });
  const p = await createProduct(t.db, { businessId: w.businessId, priceMinor: 4500 });
  return { regionId: w.regionId, businessId: w.businessId, branchId: w.branchId, owner: w.owner, variantId: p.variantId };
}

/** Default policy = demo seed `passportProgram` shape. */
export const DEMO_PASSPORT_POLICY = {
  purchaseRule: {
    minimumNetMerchandiseMinor: 1,
    completionRequired: true,
    oneStampPerOrder: true,
    allowedAssurance: ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'],
  },
  historyExpires: false,
};

export async function createPassportProgram(
  db: Db,
  opts: { regionId: string; policy?: unknown; active?: boolean; nameEn?: string; nameAr?: string | null; policyVersion?: number },
) {
  return db.one<{ id: string }>(
    `INSERT INTO passport_programs(region_id, name_en, name_ar, policy_version, policy, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [
      opts.regionId,
      opts.nameEn ?? 'Liwa Passport (synthetic)',
      opts.nameAr === undefined ? 'جواز ليوا' : opts.nameAr,
      opts.policyVersion ?? 1,
      JSON.stringify(opts.policy ?? DEMO_PASSPORT_POLICY),
      opts.active ?? true,
    ],
  );
}

async function createGuestSession(db: Db): Promise<string> {
  const row = await db.one<{ id: string }>(
    `INSERT INTO sessions(token_hash, session_kind, csrf_secret_hash, expires_at) VALUES ($1,'GUEST',$2, now() + interval '1 day') RETURNING id`,
    [randomBytes(16).toString('hex'), randomBytes(16).toString('hex')],
  );
  return row.id;
}

/**
 * Inserts a paid merchant order. `customerUserId: null` (default when `guest`) is an unclaimed guest purchase.
 * When the order is COMPLETED and `publish` is not false, `order.completed` is published in the same transaction.
 */
export async function createOrder(
  t: TestApp,
  w: SaleWorld,
  opts: {
    customerUserId?: string | null;
    guest?: boolean;
    channel?: 'IN_STORE' | 'ONLINE';
    status?: OrderStatus;
    assurance?: Assurance;
    lines?: LineSpec[];
    deliveryMinor?: number;
    feeMinor?: number;
    publish?: boolean;
  } = {},
): Promise<CreatedOrder> {
  const db = t.db;
  const guest = opts.guest ?? false;
  const customerUserId = guest ? null : (opts.customerUserId ?? null);
  const channel = opts.channel ?? 'IN_STORE';
  const status = opts.status ?? 'COMPLETED';
  const assurance = opts.assurance ?? 'MERCHANT_CONFIRMED';
  const lines = (opts.lines ?? [{ unitPriceMinor: 4500, quantity: 2 }]).map((l) => {
    const quantity = l.quantity ?? 1;
    const discount = l.discountMinor ?? 0;
    const paid = l.unitPriceMinor * quantity - discount;
    return { ...l, quantity, discount, paid, tax: l.taxIncludedMinor ?? 0 };
  });
  const delivery = opts.deliveryMinor ?? 0;
  const fee = opts.feeMinor ?? 0;
  const merchandise = lines.reduce((s, l) => s + l.paid, 0);
  const tax = lines.reduce((s, l) => s + l.tax, 0);
  const total = merchandise + delivery + fee;
  const method = assurance === 'PROVIDER_VERIFIED' ? 'PROVIDER_CARD' : assurance === 'SIMULATED' ? 'DEMO_WALLET' : 'CASH';

  const result = await db.transaction(async () => {
    const guestSessionId = guest ? await createGuestSession(db) : null;
    const checkout = await db.one<{ id: string }>(
      `INSERT INTO checkouts(region_id, business_id, branch_id, source, created_by, payer_user_id, payer_guest_session_id, status,
                             total_minor, snapshot, opened_at, paid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'PAID',$8,'{}', now(), now()) RETURNING id`,
      [w.regionId, w.businessId, w.branchId, channel, w.owner.id, customerUserId, guestSessionId, total],
    );
    const payment = await db.one<{ id: string }>(
      `INSERT INTO payment_attempts(checkout_id, method, provider, provider_reference, provider_idempotency_key, status, assurance,
                                    amount_minor, confirmed_by, captured_at, applied_to_checkout, is_simulated)
       VALUES ($1,$2,$3,$4,$5,'SUCCEEDED',$6,$7,$8, now(), true, $9) RETURNING id`,
      [
        checkout.id,
        method,
        method === 'CASH' ? 'manual' : 'simulator',
        method === 'CASH' ? null : `sim-${randomUUID()}`,
        `idem-${randomUUID()}`,
        assurance,
        total,
        method === 'CASH' ? w.owner.id : null,
        assurance === 'SIMULATED',
      ],
    );
    const order = await db.one<{ id: string }>(
      `INSERT INTO orders(checkout_id, business_id, branch_id, customer_user_id, guest_session_id, reference, channel, status,
                          merchandise_minor, delivery_minor, fee_minor, tax_included_minor, total_minor, completed_at, assurance, terms_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'{}') RETURNING id`,
      [
        checkout.id,
        w.businessId,
        w.branchId,
        customerUserId,
        guestSessionId,
        `LW-${randomUUID().slice(0, 13).toUpperCase()}`,
        channel,
        status,
        merchandise,
        delivery,
        fee,
        tax,
        total,
        status === 'COMPLETED' ? new Date() : null,
        assurance,
      ],
    );
    const lineIds: string[] = [];
    for (const l of lines) {
      const cl = await db.one<{ id: string }>(
        `INSERT INTO checkout_lines(checkout_id, business_id, branch_id, variant_id, quantity, unit_price_minor, discount_minor,
                                    paid_allocation_minor, tax_included_minor, snapshot)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'{}') RETURNING id`,
        [checkout.id, w.businessId, w.branchId, w.variantId, l.quantity, l.unitPriceMinor, l.discount, l.paid, l.tax],
      );
      const ol = await db.one<{ id: string }>(
        `INSERT INTO order_lines(order_id, checkout_line_id, variant_id, quantity, paid_minor, tax_included_minor, snapshot)
         VALUES ($1,$2,$3,$4,$5,$6,'{}') RETURNING id`,
        [order.id, cl.id, w.variantId, l.quantity, l.paid, l.tax],
      );
      lineIds.push(ol.id);
    }
    await db.exec(`INSERT INTO order_payment_allocations(payment_attempt_id, order_id, amount_minor) VALUES ($1,$2,$3)`, [
      payment.id,
      order.id,
      total,
    ]);
    if (guest) {
      await db.exec(`INSERT INTO receipt_claims(checkout_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '7 days')`, [
        checkout.id,
        randomBytes(16).toString('hex'),
      ]);
    }
    if (status === 'COMPLETED' && opts.publish !== false) await publishOrderCompleted(t, order.id);
    return { orderId: order.id, checkoutId: checkout.id, paymentAttemptId: payment.id, lineIds, guestSessionId };
  });
  return { ...result, merchandiseMinor: merchandise, totalMinor: total };
}

/** Publishes `order.completed` built from the current order row (joins an ambient transaction if any). */
export async function publishOrderCompleted(t: TestApp, orderId: string): Promise<string> {
  return t.db.transaction(async () => {
    const o = await t.db.one(
      `SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id WHERE o.id = $1`,
      [orderId],
    );
    return outboxOf(t).publish({
      type: 'order.completed',
      aggregateType: 'order',
      aggregateId: orderId,
      aggregateVersion: o.version,
      payload: {
        orderId,
        checkoutId: o.checkout_id,
        businessId: o.business_id,
        branchId: o.branch_id,
        regionId: o.region_id,
        customerUserId: o.customer_user_id,
        channel: o.channel,
        assurance: o.assurance,
        eligibleMerchandiseMinor: o.merchandise_minor,
        totalMinor: o.total_minor,
        completedAt: o.completed_at ? new Date(o.completed_at).toISOString() : new Date().toISOString(),
      },
    });
  });
}

/** Moves an order to a fulfillment status (e.g. SHIPPED, then COMPLETED) and publishes order.completed on completion. */
export async function setOrderStatus(t: TestApp, orderId: string, status: OrderStatus, opts: { publish?: boolean } = {}): Promise<void> {
  await t.db.transaction(async () => {
    await t.db.exec(
      `UPDATE orders SET status = $2, completed_at = CASE WHEN $2 = 'COMPLETED' THEN now() ELSE completed_at END,
                         version = version + 1, updated_at = now() WHERE id = $1`,
      [orderId, status],
    );
    if (status === 'COMPLETED' && opts.publish !== false) await publishOrderCompleted(t, orderId);
  });
}

/** Attaches an unclaimed guest order to a verified user (one-time receipt claim) and publishes `order.claimed`. */
export async function claimGuestOrder(t: TestApp, orderId: string, userId: string, opts: { publish?: boolean } = {}): Promise<void> {
  await t.db.transaction(async () => {
    const o = await t.db.one(
      `UPDATE orders o SET customer_user_id = $2, version = o.version + 1, updated_at = now()
         FROM businesses b WHERE o.id = $1 AND b.id = o.business_id AND (o.customer_user_id IS NULL OR o.customer_user_id = $2)
       RETURNING o.*, b.region_id`,
      [orderId, userId],
    );
    await t.db.exec(
      `UPDATE receipt_claims SET claimed_by = $2, claimed_at = COALESCE(claimed_at, now()), updated_at = now() WHERE checkout_id = $1`,
      [o.checkout_id, userId],
    );
    if (opts.publish !== false) await publishOrderClaimed(t, orderId);
  });
}

export async function publishOrderClaimed(t: TestApp, orderId: string): Promise<string> {
  return t.db.transaction(async () => {
    const o = await t.db.one(`SELECT o.*, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id WHERE o.id = $1`, [orderId]);
    return outboxOf(t).publish({
      type: 'order.claimed',
      aggregateType: 'order',
      aggregateId: orderId,
      aggregateVersion: o.version,
      payload: { orderId, businessId: o.business_id, regionId: o.region_id, customerUserId: o.customer_user_id, status: o.status },
    });
  });
}

/**
 * Records a line-allocated refund. With status SUCCEEDED (default) it updates the order/payment financial status
 * and publishes `refund.succeeded`; PENDING refunds publish nothing (a request is not a completed refund).
 */
export async function refundOrder(
  t: TestApp,
  orderId: string,
  opts: {
    lines: Array<{ orderLineId: string; amountMinor: number; quantity?: number }>;
    status?: 'PENDING' | 'SUCCEEDED';
    publish?: boolean;
    requestedBy?: string;
  },
): Promise<string> {
  const db = t.db;
  const status = opts.status ?? 'SUCCEEDED';
  return db.transaction(async () => {
    const o = await db.one(
      `SELECT o.*, b.region_id, b.owner_user_id, pa.id AS payment_attempt_id
         FROM orders o JOIN businesses b ON b.id = o.business_id
         JOIN order_payment_allocations opa ON opa.order_id = o.id JOIN payment_attempts pa ON pa.id = opa.payment_attempt_id
        WHERE o.id = $1 FOR UPDATE OF o`,
      [orderId],
    );
    const amount = opts.lines.reduce((s, l) => s + l.amountMinor, 0);
    const refund = await db.one<{ id: string }>(
      `INSERT INTO refunds(order_id, payment_attempt_id, refund_scope, requested_by, amount_minor, status, reason, source_key, confirmed_at)
       VALUES ($1,$2,'ORDER',$3,$4,$5,'Customer return (synthetic)',$6, CASE WHEN $5 = 'SUCCEEDED' THEN now() END) RETURNING id`,
      [orderId, o.payment_attempt_id, opts.requestedBy ?? o.owner_user_id, amount, status, `refund-${randomUUID()}`],
    );
    for (const l of opts.lines) {
      await db.exec(`INSERT INTO refund_lines(refund_id, order_line_id, kind, quantity, amount_minor) VALUES ($1,$2,'MERCHANDISE',$3,$4)`, [
        refund.id,
        l.orderLineId,
        l.quantity ?? null,
        l.amountMinor,
      ]);
    }
    if (status !== 'SUCCEEDED') return refund.id;
    const sums = await db.one<{ refunded: number; merch_refunded: number }>(
      `SELECT COALESCE(sum(r.amount_minor), 0)::bigint AS refunded,
              COALESCE((SELECT sum(rl.amount_minor) FROM refund_lines rl JOIN refunds r2 ON r2.id = rl.refund_id
                         WHERE r2.order_id = $1 AND r2.status = 'SUCCEEDED' AND rl.kind = 'MERCHANDISE'), 0)::bigint AS merch_refunded
         FROM refunds r WHERE r.order_id = $1 AND r.status = 'SUCCEEDED'`,
      [orderId],
    );
    const fully = sums.refunded >= o.total_minor;
    await db.exec(`UPDATE orders SET financial_status = $2, version = version + 1, updated_at = now() WHERE id = $1`, [
      orderId,
      fully ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
    ]);
    await db.exec(`UPDATE payment_attempts SET status = $2, updated_at = now() WHERE id = $1`, [
      o.payment_attempt_id,
      fully ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
    ]);
    if (opts.publish !== false) {
      await outboxOf(t).publish({
        type: 'refund.succeeded',
        aggregateType: 'refund',
        aggregateId: refund.id,
        aggregateVersion: 1,
        payload: {
          refundId: refund.id,
          orderId,
          businessId: o.business_id,
          regionId: o.region_id,
          customerUserId: o.customer_user_id,
          amountMinor: amount,
          remainingEligibleMerchandiseMinor: Math.max(0, o.merchandise_minor - sums.merch_refunded),
          fullyRefunded: fully,
        },
      });
    }
    return refund.id;
  });
}

/** Publishes a `moderation.decided` event (moderation workstream contract) for consumer tests. */
export async function publishModerationDecision(
  t: TestApp,
  payload: { resourceType: string; resourceId: string; decision: string; regionId: string; reportId?: string; reason?: string },
): Promise<string> {
  const reportId = payload.reportId ?? randomUUID();
  return t.db.transaction(() =>
    outboxOf(t).publish({
      type: 'moderation.decided',
      aggregateType: 'moderation_report',
      aggregateId: reportId,
      payload: { ...payload, reportId },
    }),
  );
}
