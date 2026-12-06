import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of access grants. Business ownership blocks deletion (ownership transfer is a separate audited
 * workflow; a business cannot be left without an accountable owner — BR-009). Other grants are revoked at once.
 */
@Injectable()
export class MembershipsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'access';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const businesses = await this.db.query(
      `SELECT m.business_id, b.name_en, m.role, m.permissions, m.status, m.created_at
         FROM business_memberships m JOIN businesses b ON b.id = m.business_id WHERE m.user_id = $1 ORDER BY m.created_at`,
      [userId],
    );
    const regions = await this.db.query(
      `SELECT m.region_id, r.name_en, m.role, m.permissions, m.status, m.created_at
         FROM region_memberships m JOIN regions r ON r.id = m.region_id WHERE m.user_id = $1 ORDER BY m.created_at`,
      [userId],
    );
    const platform = await this.db.query(`SELECT role, created_at, revoked_at FROM platform_roles WHERE user_id = $1 ORDER BY created_at`, [userId]);
    return {
      businessMemberships: businesses.map((m) => ({
        businessId: m.business_id,
        businessName: m.name_en,
        role: m.role,
        permissions: m.permissions,
        status: m.status,
        since: iso(m.created_at),
      })),
      regionMemberships: regions.map((m) => ({
        regionId: m.region_id,
        regionName: m.name_en,
        role: m.role,
        permissions: m.permissions,
        status: m.status,
        since: iso(m.created_at),
      })),
      platformRoles: platform.map((p) => ({ role: p.role, since: iso(p.created_at), revokedAt: iso(p.revoked_at) })),
    };
  }

  async deletionBlockers(userId: string): Promise<string[]> {
    const owner = await this.db.maybeOne(
      `SELECT 1 FROM businesses b WHERE b.status <> 'ARCHIVED' AND (b.owner_user_id = $1 OR EXISTS (
         SELECT 1 FROM business_memberships m WHERE m.business_id = b.id AND m.user_id = $1 AND m.role = 'OWNER' AND m.status = 'ACTIVE'))
       LIMIT 1`,
      [userId],
    );
    return owner ? ['BUSINESS_OWNER'] : [];
  }

  async restrict(userId: string): Promise<PrivacyCounts> {
    const b = await this.db.exec(
      `UPDATE business_memberships SET status = 'REVOKED', updated_at = now() WHERE user_id = $1 AND status = 'ACTIVE' AND role <> 'OWNER'`,
      [userId],
    );
    const r = await this.db.exec(`UPDATE region_memberships SET status = 'REVOKED', updated_at = now() WHERE user_id = $1 AND status = 'ACTIVE'`, [
      userId,
    ]);
    const p = await this.db.exec(`UPDATE platform_roles SET revoked_at = now(), updated_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [
      userId,
    ]);
    return { businessMembershipsRevoked: b.rowCount, regionMembershipsRevoked: r.rowCount, platformRolesRevoked: p.rowCount };
  }
}
