import { randomUUID } from 'node:crypto';
import { Db } from '../../../src/core/database/db';
import { createUser } from './identity';

/** Merchant/moderation fixtures (BE-004/BE-005/BE-035). Synthetic data only. */

export const ALWAYS_OPEN = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '00:00', closesLocal: '00:00', closesNextDay: true }));

/** A valid BranchInput request body (permanent, always open, Dubai time). */
export function branchInput(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Date stall (synthetic)',
    kind: 'PERMANENT',
    publicAddress: 'Liwa Date Festival grounds, stall 12 (synthetic)',
    coordinates: { latitude: 23.1352, longitude: 53.7745 },
    timezone: 'Asia/Dubai',
    hours: ALWAYS_OPEN,
    ...overrides,
  };
}

/** A valid BusinessCreate request body. */
export function businessInput(regionId: string, overrides: Record<string, unknown> = {}) {
  return {
    regionId,
    name: { en: 'Synthetic Dates Co', ar: 'شركة تمور تجريبية' },
    description: { en: 'Family date farm (synthetic test data)' },
    category: 'FOOD',
    publicContact: { phone: '+971500000000', website: 'https://example.com' },
    ...overrides,
  };
}

/** A paid in-store order and a published review for it (reviews require a qualifying order). */
export async function createReview(
  db: Db,
  opts: { businessId: string; branchId: string; regionId: string; rating?: number; body?: string; authorId?: string },
) {
  const author = opts.authorId ? { id: opts.authorId } : await createUser(db, { displayName: 'Reviewer (synthetic)' });
  const checkout = await db.one<{ id: string }>(
    `INSERT INTO checkouts(region_id, business_id, branch_id, source, status, total_minor, paid_at)
     VALUES ($1,$2,$3,'IN_STORE','PAID',4500, now()) RETURNING id`,
    [opts.regionId, opts.businessId, opts.branchId],
  );
  const order = await db.one<{ id: string }>(
    `INSERT INTO orders(checkout_id, business_id, branch_id, customer_user_id, reference, channel, status, merchandise_minor, total_minor,
                        assurance, terms_snapshot, completed_at)
     VALUES ($1,$2,$3,$4,$5,'IN_STORE','COMPLETED',4500,4500,'MERCHANT_CONFIRMED','{}', now()) RETURNING id`,
    [checkout.id, opts.businessId, opts.branchId, author.id, `ORD-${randomUUID().slice(0, 10)}`],
  );
  const review = await db.one<{ id: string }>(
    `INSERT INTO reviews(order_id, business_id, user_id, rating, body) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [order.id, opts.businessId, author.id, opts.rating ?? 1, opts.body ?? 'The dates were dry and the stall was closed at the posted time.'],
  );
  return { reviewId: review.id, orderId: order.id, checkoutId: checkout.id, authorId: author.id };
}

export async function createPost(db: Db, opts: { businessId: string; regionId: string; status?: 'DRAFT' | 'PUBLISHED' | 'HIDDEN' }) {
  return db.one<{ id: string }>(
    `INSERT INTO posts(region_id, business_id, kind, title_en, body_en, starts_at, status)
     VALUES ($1,$2,'ANNOUNCEMENT','Fresh harvest today (synthetic)','Come by the stall.', now() - interval '1 hour', $3) RETURNING id`,
    [opts.regionId, opts.businessId, opts.status ?? 'PUBLISHED'],
  );
}

/** Latest outbox events for an aggregate, oldest first. */
export async function outboxEvents(db: Db, aggregateId: string) {
  return db.query<{ event_type: string; payload: Record<string, unknown>; aggregate_type: string }>(
    `SELECT event_type, payload, aggregate_type FROM outbox_events WHERE aggregate_id = $1 ORDER BY aggregate_version, created_at`,
    [aggregateId],
  );
}
