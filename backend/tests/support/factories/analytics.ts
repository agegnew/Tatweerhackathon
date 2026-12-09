import { randomUUID } from 'node:crypto';
import { TestClient } from '../client';
import type { TestApp } from '../harness';
import { addMember, addRegionMember, createUser } from './identity';

/** Reporting (BE-034) helpers for integration tests. Synthetic data only. */

const q = (from: Date, to: Date) => `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
export const merchantReportPath = (businessId: string, from: Date, to: Date) => `/v1/businesses/${businessId}/reports?${q(from, to)}`;
export const regionalReportPath = (regionId: string, from: Date, to: Date) => `/v1/admin/regions/${regionId}/analytics?${q(from, to)}`;

/** The last `days` days, ending one minute from now (order fixtures complete at now()). */
export function recentWindow(days = 1): { from: Date; to: Date } {
  const to = new Date(Date.now() + 60_000);
  return { from: new Date(to.getTime() - days * 86_400_000), to };
}

export const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

/** Moves an order's completion instant (inside/outside a window, or across a local midnight). */
export async function setCompletedAt(t: TestApp, orderId: string, at: Date | string): Promise<void> {
  await t.db.exec(`UPDATE orders SET completed_at = $2 WHERE id = $1`, [orderId, new Date(at)]);
}

/** A signed-in region member. ANALYST holds only region.analytics.read; REVIEWER does not hold it. */
export async function regionMember(
  t: TestApp,
  regionId: string,
  role: 'COMMUNITY_ADMIN' | 'REVIEWER' | 'SUPPORT' | 'ANALYST',
): Promise<TestClient> {
  const u = await createUser(t.db, { displayName: `${role} (synthetic)` });
  await addRegionMember(t.db, { regionId, userId: u.id, role });
  return t.client().actAs(u.id);
}

/** A signed-in business member with extra permissions (MANAGER/STAFF defaults exclude analytics.read). */
export async function businessMember(
  t: TestApp,
  businessId: string,
  role: 'MANAGER' | 'STAFF',
  permissions: string[] = [],
): Promise<TestClient> {
  const u = await createUser(t.db, { displayName: `${role} (synthetic)` });
  await addMember(t.db, { businessId, userId: u.id, role, permissions, allBranches: true });
  return t.client().actAs(u.id);
}

/** A confirmed counter redemption of a merchant-funded reward (direct rows; the redemption flow itself is covered by rewards.spec). */
export async function confirmedRedemption(t: TestApp, opts: { businessId: string; userId: string; confirmedAt?: Date }): Promise<string> {
  const def = await t.db.one<{ id: string }>(
    `INSERT INTO reward_definitions(business_id, title_en, kind, terms, quantity_cap, funding_reference, valid_until, status)
     VALUES ($1, 'Date sample (synthetic)', 'PRODUCT', '{}', 10, 'merchant-funded-test', now() + interval '30 days', 'ACTIVE') RETURNING id`,
    [opts.businessId],
  );
  const grant = await t.db.one<{ id: string }>(
    `INSERT INTO reward_grants(reward_definition_id, user_id, source_key, status, terms_snapshot, expires_at)
     VALUES ($1, $2, $3, 'REDEEMED', '{}', now() + interval '30 days') RETURNING id`,
    [def.id, opts.userId, `test-${randomUUID()}`],
  );
  const redemption = await t.db.one<{ id: string }>(
    `INSERT INTO reward_redemptions(reward_grant_id, business_id, token_hash, status, expires_at, confirmed_at)
     VALUES ($1, $2, $3, 'CONFIRMED', now() + interval '10 minutes', $4) RETURNING id`,
    [grant.id, opts.businessId, `hash-${randomUUID()}`, opts.confirmedAt ?? new Date()],
  );
  return redemption.id;
}

export interface ReportMetric {
  name: string;
  value: number;
  channel: string;
  assurance: string;
  denominator?: number;
  definition: string;
}

/** One metric row of a report; fails with the list of present rows when it is missing. */
export function metric(report: { metrics: ReportMetric[] }, name: string, channel: string, assurance: string): ReportMetric {
  const row = report.metrics.find((m) => m.name === name && m.channel === channel && m.assurance === assurance);
  if (!row) {
    throw new Error(`metric ${name}/${channel}/${assurance} missing; have ${report.metrics.map((m) => `${m.name}/${m.channel}/${m.assurance}`).join(', ')}`);
  }
  return row;
}
