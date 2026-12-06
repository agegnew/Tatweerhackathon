import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

/** BE-036 share of follows: exported, and removed as soon as deletion is requested (merchants stop counting them). */
@Injectable()
export class FollowsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'follows';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT f.business_id, b.name_en, f.created_at FROM follows f JOIN businesses b ON b.id = f.business_id
        WHERE f.user_id = $1 ORDER BY f.created_at`,
      [userId],
    );
    return rows.map((r) => ({ businessId: r.business_id, businessName: r.name_en, since: new Date(r.created_at).toISOString() }));
  }

  async restrict(userId: string): Promise<PrivacyCounts> {
    const r = await this.db.exec(`DELETE FROM follows WHERE user_id = $1`, [userId]);
    return { followsRemoved: r.rowCount };
  }
}
