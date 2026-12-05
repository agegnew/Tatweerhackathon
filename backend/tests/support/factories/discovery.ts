import { randomUUID } from 'node:crypto';
import { Db } from '../../../src/core/database/db';
import { createBranch } from './identity';

/** Discovery/route fixtures. Synthetic Liwa-area coordinates only (demo fixtures use ~23.11 N, 53.78 E). */

export const LIWA = {
  festival: { latitude: 23.11, longitude: 53.78 },
  stallA: { latitude: 23.112, longitude: 53.783 },
  stallB: { latitude: 23.116, longitude: 53.789 },
  mezairaa: { latitude: 23.143, longitude: 53.788 },
  /** ~90 km away (Ruwais direction) — outside a short walking/driving reach. */
  farAway: { latitude: 24.11, longitude: 52.73 },
};

export interface Interval {
  opensLocal: string;
  closesLocal: string;
  closesNextDay?: boolean;
}

/** Replaces a branch's weekly hours with the same interval(s) on every weekday (or the given weekdays). */
export async function setHours(db: Db, branchId: string, intervals: Interval[], weekdays = [0, 1, 2, 3, 4, 5, 6]) {
  await db.exec(`DELETE FROM branch_hours WHERE branch_id = $1`, [branchId]);
  for (const weekday of weekdays) {
    for (const i of intervals) {
      await db.exec(
        `INSERT INTO branch_hours(branch_id, weekday, opens_local, closes_local, closes_next_day) VALUES ($1,$2,$3,$4,$5)`,
        [branchId, weekday, i.opensLocal, i.closesLocal, i.closesNextDay ?? false],
      );
    }
  }
}

export async function addException(db: Db, branchId: string, localDate: string, opts: { closed: boolean; intervals?: Interval[] }) {
  await db.exec(
    `INSERT INTO branch_exceptions(branch_id, local_date, closed, intervals, reason) VALUES ($1,$2,$3,$4,'test fixture')`,
    [branchId, localDate, opts.closed, JSON.stringify((opts.intervals ?? []).map((i) => ({ ...i, closesNextDay: i.closesNextDay ?? false })))],
  );
}

/** A branch at a point with explicit hours (default 09:00-21:00 daily). */
export async function createStall(
  db: Db,
  opts: {
    businessId: string;
    regionId: string;
    at: { latitude: number; longitude: number };
    name?: string;
    kind?: 'PERMANENT' | 'TEMPORARY' | 'PICKUP';
    status?: 'ACTIVE' | 'HIDDEN' | 'CLOSED';
    validFrom?: Date | null;
    validUntil?: Date | null;
    hours?: Interval[];
  },
) {
  const branch = await createBranch(db, {
    businessId: opts.businessId,
    regionId: opts.regionId,
    name: opts.name,
    kind: opts.kind,
    status: opts.status,
    lat: opts.at.latitude,
    lng: opts.at.longitude,
    validFrom: opts.validFrom ?? null,
    validUntil: opts.validUntil ?? null,
    alwaysOpen: false,
  });
  await setHours(db, branch.id, opts.hours ?? [{ opensLocal: '09:00', closesLocal: '21:00' }]);
  return branch;
}

export async function createMedia(
  db: Db,
  opts: { businessId: string; regionId: string; uploadedBy: string; status?: string; kind?: 'IMAGE' | 'VIDEO' | 'DOCUMENT'; approvedKey?: string | null },
) {
  const id = randomUUID();
  const status = opts.status ?? 'APPROVED';
  return db.one<{ id: string; object_key: string; approved_object_key: string | null }>(
    `INSERT INTO media_assets(id, business_id, region_id, uploaded_by, kind, object_key, approved_object_key, mime_type, size_bytes, status, alt_text_en)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'image/webp',2048,$8,'Synthetic logo') RETURNING id, object_key, approved_object_key`,
    [
      id,
      opts.businessId,
      opts.regionId,
      opts.uploadedBy,
      opts.kind ?? 'IMAGE',
      `private/originals/${id}`,
      opts.approvedKey === undefined ? (status === 'APPROVED' ? `approved/${id}.webp` : null) : opts.approvedKey,
      status,
    ],
  );
}

export async function createPassportChallenge(
  db: Db,
  opts: { regionId: string; businessIds: string[]; status?: 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'ENDED'; startsAt?: Date; endsAt?: Date },
) {
  const program = await db.one<{ id: string }>(
    `INSERT INTO passport_programs(region_id, name_en, policy) VALUES ($1,'Liwa Passport (synthetic)','{}') RETURNING id`,
    [opts.regionId],
  );
  return db.one<{ id: string }>(
    `INSERT INTO challenges(program_id, title_en, version, rules, starts_at, ends_at, status)
     VALUES ($1,'Meet local makers (synthetic)',1,$2,$3,$4,$5) RETURNING id`,
    [
      program.id,
      JSON.stringify({ eligibleBusinessIds: opts.businessIds, targetCount: 2, repeatable: false }),
      opts.startsAt ?? new Date(Date.now() - 86_400_000),
      opts.endsAt ?? new Date(Date.now() + 30 * 86_400_000),
      opts.status ?? 'PUBLISHED',
    ],
  );
}

export async function createPublishedOffer(db: Db, opts: { businessId: string; startsAt?: Date; endsAt?: Date; status?: string }) {
  const offer = await db.one<{ id: string }>(`INSERT INTO offers(business_id, title_en, status) VALUES ($1,'10% off dates (synthetic)',$2) RETURNING id`, [
    opts.businessId,
    opts.status ?? 'PUBLISHED',
  ]);
  await db.exec(
    `INSERT INTO offer_versions(offer_id, version, kind, rules, starts_at, ends_at, max_redemptions, per_customer_limit, published_at)
     VALUES ($1,1,'PERCENT','{"percent":10}',$2,$3,100,1, now())`,
    [offer.id, opts.startsAt ?? new Date(Date.now() - 3_600_000), opts.endsAt ?? new Date(Date.now() + 86_400_000)],
  );
  return offer;
}

/** Dubai local date (YYYY-MM-DD) `days` from now. */
export function dubaiDate(days = 0): string {
  const d = new Date(Date.now() + 4 * 3_600_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** UTC instant of a Dubai (UTC+4) wall-clock time on a local date. */
export function dubaiTime(localDate: string, hhmm: string): Date {
  return new Date(`${localDate}T${hhmm}:00+04:00`);
}
