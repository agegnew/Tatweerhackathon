import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of community campaigns. Campaign acceptances, declines and withdrawals a person signed on behalf of a
 * business are contractual records (BR-034): they are exported, kept under the retention policy and stay linked to
 * the anonymized account (no erasure of the acceptance evidence). Fulfillment operator grants are access rights:
 * they are revoked as soon as deletion is accepted.
 */
@Injectable()
export class CampaignsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'campaigns';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const decisions = await this.db.query(
      `SELECT p.id, p.business_id, b.name_en AS business_name, v.campaign_id, c.name_en AS campaign_name, v.version, p.status,
              p.accepted_by = $1 AS accepted_by_me, p.accepted_at, p.decided_by = $1 AS decided_by_me, p.decided_at
         FROM campaign_participations p
         JOIN campaign_versions v ON v.id = p.campaign_version_id
         JOIN campaigns c ON c.id = v.campaign_id
         JOIN businesses b ON b.id = p.business_id
        WHERE p.accepted_by = $1 OR p.decided_by = $1
        ORDER BY p.created_at, p.id LIMIT 5000`,
      [userId],
    );
    const grants = await this.db.query(
      `SELECT v.campaign_id, c.name_en AS campaign_name, v.version, g.permissions, g.created_at, g.revoked_at
         FROM campaign_operator_grants g JOIN campaign_versions v ON v.id = g.campaign_version_id JOIN campaigns c ON c.id = v.campaign_id
        WHERE g.user_id = $1 ORDER BY g.created_at, g.id`,
      [userId],
    );
    if (!decisions.length && !grants.length) return undefined;
    return {
      participationDecisions: decisions.map((d) => ({
        participationId: d.id,
        businessId: d.business_id,
        businessName: d.business_name,
        campaignId: d.campaign_id,
        campaignName: d.campaign_name,
        campaignVersion: d.version,
        status: d.status,
        acceptedAt: d.accepted_by_me ? iso(d.accepted_at) : null,
        decidedAt: d.decided_by_me ? iso(d.decided_at) : null,
      })),
      operatorGrants: grants.map((g) => ({
        campaignId: g.campaign_id,
        campaignName: g.campaign_name,
        campaignVersion: g.version,
        permissions: g.permissions,
        grantedAt: iso(g.created_at),
        revokedAt: iso(g.revoked_at),
      })),
    };
  }

  async restrict(userId: string): Promise<PrivacyCounts> {
    return { operatorGrantsRevoked: await this.revokeGrants(userId) };
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    return { operatorGrantsRevoked: await this.revokeGrants(userId) };
  }

  private async revokeGrants(userId: string): Promise<number> {
    const r = await this.db.exec(`UPDATE campaign_operator_grants SET revoked_at = now(), updated_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [
      userId,
    ]);
    return r.rowCount;
  }
}
