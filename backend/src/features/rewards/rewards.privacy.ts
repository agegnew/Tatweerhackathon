import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of rewards. Unspent grants (AVAILABLE, or RESERVED with the reservation released) are revoked when
 * the account is erased — nobody can redeem them any more. Redeemed grants are funding evidence and are kept.
 */
@Injectable()
export class RewardsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'rewards';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT g.id, d.title_en, d.business_id, b.name_en AS business_name, d.kind, g.status, g.status_reason, g.expires_at, g.created_at
         FROM reward_grants g JOIN reward_definitions d ON d.id = g.reward_definition_id LEFT JOIN businesses b ON b.id = d.business_id
        WHERE g.user_id = $1 ORDER BY g.created_at, g.id`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      title: r.title_en,
      businessId: r.business_id,
      businessName: r.business_name,
      kind: r.kind,
      status: r.status,
      statusReason: r.status_reason,
      expiresAt: iso(r.expires_at),
      grantedAt: iso(r.created_at),
    }));
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const released = await this.db.exec(
      `UPDATE reward_redemptions SET status = 'RELEASED', updated_at = now()
        WHERE status = 'RESERVED' AND reward_grant_id IN (SELECT id FROM reward_grants WHERE user_id = $1)`,
      [userId],
    );
    const revoked = await this.db.exec(
      `UPDATE reward_grants SET status = 'REVOKED', status_reason = 'Account deleted at the holder''s request', version = version + 1, updated_at = now()
        WHERE user_id = $1 AND status IN ('AVAILABLE','RESERVED')`,
      [userId],
    );
    const { n } = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM reward_grants WHERE user_id = $1 AND status = 'REDEEMED'`, [userId]);
    return { reservationsReleased: released.rowCount, unspentGrantsRevoked: revoked.rowCount, redeemedGrantsRetained: n };
  }
}
