import { randomUUID } from 'node:crypto';
import { Db } from '../../../src/core/database/db';
import { uniquePhone } from '../client';

/** Direct-SQL fixtures for speed. Synthetic data only (BE-039). */

export async function createRegion(db: Db, opts: { slug?: string; nameEn?: string; timezone?: string } = {}) {
  return db.one<{ id: string; slug: string; timezone: string }>(
    `INSERT INTO regions(slug, name_en, name_ar, timezone) VALUES ($1,$2,$3,$4) RETURNING id, slug, timezone`,
    [opts.slug ?? `region-${randomUUID().slice(0, 8)}`, opts.nameEn ?? 'Al Dhafra (test)', 'الظفرة', opts.timezone ?? 'Asia/Dubai'],
  );
}

export async function createUser(db: Db, opts: { phone?: string; displayName?: string; locale?: 'en' | 'ar' } = {}) {
  const phone = opts.phone ?? uniquePhone();
  const user = await db.one<{ id: string }>(
    `INSERT INTO users(display_name, locale, terms_version, terms_accepted_at) VALUES ($1,$2,'2026-12-01', now()) RETURNING id`,
    [opts.displayName ?? 'Test user', opts.locale ?? 'en'],
  );
  await db.exec(`INSERT INTO user_identities(user_id, kind, normalized_identifier, verified_at) VALUES ($1,'PHONE',$2, now())`, [
    user.id,
    phone,
  ]);
  return { id: user.id, phone };
}

export type BusinessStatus = 'DRAFT' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED' | 'SUSPENDED' | 'ARCHIVED';

/** Creates a business with an ACTIVE OWNER membership for `ownerId`. */
export async function createBusiness(
  db: Db,
  opts: { ownerId: string; regionId: string; status?: BusinessStatus; nameEn?: string; category?: string },
) {
  const b = await db.one<{ id: string; slug: string }>(
    `INSERT INTO businesses(region_id, owner_user_id, slug, name_en, name_ar, description_en, category, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, slug`,
    [
      opts.regionId,
      opts.ownerId,
      `biz-${randomUUID().slice(0, 12)}`,
      opts.nameEn ?? 'Synthetic Dates Stall (demo)',
      'كشك تمور تجريبي',
      'Synthetic test merchant',
      opts.category ?? 'FOOD',
      opts.status ?? 'VERIFIED',
    ],
  );
  await db.exec(`INSERT INTO business_memberships(business_id, user_id, role, all_branches) VALUES ($1,$2,'OWNER', true)`, [
    b.id,
    opts.ownerId,
  ]);
  return b;
}

export async function addMember(
  db: Db,
  opts: {
    businessId: string;
    userId: string;
    role: 'MANAGER' | 'STAFF';
    permissions?: string[];
    allBranches?: boolean;
    branchIds?: string[];
  },
) {
  const m = await db.one<{ id: string }>(
    `INSERT INTO business_memberships(business_id, user_id, role, permissions, all_branches) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [opts.businessId, opts.userId, opts.role, opts.permissions ?? [], opts.allBranches ?? false],
  );
  for (const branchId of opts.branchIds ?? []) {
    await db.exec(`INSERT INTO membership_branches(membership_id, branch_id, business_id) VALUES ($1,$2,$3)`, [
      m.id,
      branchId,
      opts.businessId,
    ]);
  }
  return m;
}

export async function createBranch(
  db: Db,
  opts: {
    businessId: string;
    regionId: string;
    name?: string;
    kind?: 'PERMANENT' | 'TEMPORARY' | 'PICKUP';
    lat?: number;
    lng?: number;
    status?: 'ACTIVE' | 'HIDDEN' | 'CLOSED';
    validFrom?: Date | null;
    validUntil?: Date | null;
    /** Adds 7-day 00:00-23:59 hours unless false. */
    alwaysOpen?: boolean;
  },
) {
  const branch = await db.one<{ id: string }>(
    `INSERT INTO branches(business_id, region_id, name, kind, public_address, location, valid_from, valid_until, status)
     VALUES ($1,$2,$3,$4,$5, ST_SetSRID(ST_MakePoint($6,$7),4326)::geography, $8, $9, $10) RETURNING id`,
    [
      opts.businessId,
      opts.regionId,
      opts.name ?? 'Main stall',
      opts.kind ?? 'PERMANENT',
      'Liwa Date Festival grounds (synthetic)',
      opts.lng ?? 53.7745,
      opts.lat ?? 23.1352,
      opts.validFrom ?? null,
      opts.validUntil ?? null,
      opts.status ?? 'ACTIVE',
    ],
  );
  if (opts.alwaysOpen !== false) {
    for (let d = 0; d < 7; d++) {
      await db.exec(
        `INSERT INTO branch_hours(branch_id, weekday, opens_local, closes_local, closes_next_day) VALUES ($1,$2,'00:00','23:59', false)`,
        [branch.id, d],
      );
    }
  }
  return branch;
}

export async function addRegionMember(
  db: Db,
  opts: { regionId: string; userId: string; role?: 'COMMUNITY_ADMIN' | 'REVIEWER' | 'SUPPORT' | 'ANALYST'; permissions?: string[] },
) {
  return db.one<{ id: string }>(
    `INSERT INTO region_memberships(region_id, user_id, role, permissions) VALUES ($1,$2,$3,$4) RETURNING id`,
    [opts.regionId, opts.userId, opts.role ?? 'COMMUNITY_ADMIN', opts.permissions ?? []],
  );
}

export async function addPlatformRole(db: Db, userId: string, role: 'PLATFORM_ADMIN' | 'SECURITY_OPERATOR' | 'SUPPORT_OPERATOR' = 'PLATFORM_ADMIN') {
  await db.exec(`INSERT INTO platform_roles(user_id, role, reason) VALUES ($1,$2,'test fixture')`, [userId, role]);
}

/** A verified merchant world: region, owner, business, one always-open branch. */
export async function createMerchantWorld(db: Db, opts: { regionId?: string; status?: BusinessStatus } = {}) {
  const region = opts.regionId ? { id: opts.regionId } : await createRegion(db);
  const owner = await createUser(db, { displayName: 'Owner (synthetic)' });
  const business = await createBusiness(db, { ownerId: owner.id, regionId: region.id, status: opts.status });
  const branch = await createBranch(db, { businessId: business.id, regionId: region.id });
  return { regionId: region.id, owner, businessId: business.id, branchId: branch.id };
}
