import { randomUUID } from 'node:crypto';
import { Db } from '../../../src/core/database/db';
import { DevRecordingNotificationProvider, NotificationProvider } from '../../../src/core/integrations/notifications/notification-provider';
import { OutboxService } from '../../../src/core/messaging/outbox.service';
import type { TestApp } from '../harness';

/** Fixtures for follows/consent/notification tests (BE-026/BE-027). Synthetic data only. */

export type Channel = 'EMAIL' | 'SMS' | 'PUSH' | 'IN_APP';

/** Adds a verified EMAIL identity (users are created with a PHONE identity by default). */
export async function addEmailIdentity(db: Db, userId: string, email = `visitor-${randomUUID().slice(0, 8)}@example.test`) {
  await db.exec(`INSERT INTO user_identities(user_id, kind, normalized_identifier, verified_at) VALUES ($1,'EMAIL',$2, now())`, [userId, email]);
  return email;
}

/** Direct fixture follow (the API path is covered by follows-consents.spec). */
export async function followDirect(db: Db, userId: string, businessId: string) {
  await db.exec(`INSERT INTO follows(user_id, business_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [userId, businessId]);
}

/** Direct fixture consent row (no consent_event/outbox; use the API when the evidence matters). */
export async function grantConsentDirect(
  db: Db,
  opts: { userId: string; businessId?: string; regionId?: string; channel: Channel; granted?: boolean },
) {
  const purpose = opts.businessId ? 'MERCHANT_MARKETING' : 'REGION_MARKETING';
  return db.one<{ id: string }>(
    `INSERT INTO communication_consents(user_id, business_id, region_id, channel, purpose, granted, policy_version, source)
     VALUES ($1,$2,$3,$4,$5,$6,'mkt-test-v1','TEST_FIXTURE') RETURNING id`,
    [opts.userId, opts.businessId ?? null, opts.regionId ?? null, opts.channel, purpose, opts.granted ?? true],
  );
}

/** A completed, paid in-store order (minimal checkout + order) for "previous customer" audiences. */
export async function createCompletedOrder(
  db: Db,
  opts: { regionId: string; businessId: string; branchId: string; customerUserId: string; totalMinor?: number },
) {
  const total = opts.totalMinor ?? 4500;
  const checkout = await db.one<{ id: string }>(
    `INSERT INTO checkouts(region_id, business_id, branch_id, source, payer_user_id, status, total_minor, paid_at)
     VALUES ($1,$2,$3,'IN_STORE',$4,'PAID',$5, now()) RETURNING id`,
    [opts.regionId, opts.businessId, opts.branchId, opts.customerUserId, total],
  );
  return db.one<{ id: string }>(
    `INSERT INTO orders(checkout_id, business_id, branch_id, customer_user_id, reference, channel, status, merchandise_minor,
                        total_minor, completed_at, assurance, terms_snapshot)
     VALUES ($1,$2,$3,$4,$5,'IN_STORE','COMPLETED',$6,$6, now(),'MERCHANT_CONFIRMED','{}') RETURNING id`,
    [checkout.id, opts.businessId, opts.branchId, opts.customerUserId, `ORD-${randomUUID().slice(0, 10)}`, total],
  );
}

/** Publishes a synthetic domain event exactly as a producer would (inside a transaction). */
export async function publishEvent(t: TestApp, type: string, aggregateType: string, aggregateId: string, payload: Record<string, unknown>) {
  const outbox = t.app.get(OutboxService);
  return t.db.transaction(() => outbox.publish({ type, aggregateType, aggregateId, payload }));
}

export function devProvider(t: TestApp): DevRecordingNotificationProvider {
  return t.app.get(NotificationProvider) as DevRecordingNotificationProvider;
}

export async function consentEvents(db: Db, consentId: string) {
  return db.query<{ granted: boolean; policy_version: string; source: string }>(
    `SELECT granted, policy_version, source FROM consent_events WHERE consent_id = $1 ORDER BY created_at, id`,
    [consentId],
  );
}

export async function outboxPayloads(db: Db, type: string) {
  const rows = await db.query<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM outbox_events WHERE event_type = $1 ORDER BY created_at, id`,
    [type],
  );
  return rows.map((r) => r.payload);
}
