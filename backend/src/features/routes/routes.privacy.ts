import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** BE-036 share of saved routes: exported, and deleted on erase (no location trail is ever stored). */
@Injectable()
export class RoutesPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'routes';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT id, region_id, preferences, stops, estimated_travel_seconds, estimated_spend_minor, expires_at, created_at
         FROM route_plans WHERE user_id = $1 ORDER BY created_at, id`,
      [userId],
    );
    return rows.map((r) => ({
      id: r.id,
      regionId: r.region_id,
      preferences: r.preferences,
      stops: r.stops,
      estimatedTravelSeconds: r.estimated_travel_seconds,
      estimatedSpendMinor: r.estimated_spend_minor === null ? null : Number(r.estimated_spend_minor),
      savedAt: iso(r.created_at),
      expiresAt: iso(r.expires_at),
    }));
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const r = await this.db.exec(`DELETE FROM route_plans WHERE user_id = $1`, [userId]);
    return { routePlansDeleted: r.rowCount };
  }
}
