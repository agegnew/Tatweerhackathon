import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of support cases. Cases the user opened are exported (their own text, status and resolution, not
 * staff assignment). They are dispute evidence tied to orders/businesses and are retained under D-011.
 */
@Injectable()
export class SupportPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'supportCases';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT id, business_id, order_id, kind, status, description, resolution, created_at, updated_at
         FROM support_cases WHERE opened_by = $1 ORDER BY created_at, id`,
      [userId],
    );
    return rows.map((c) => ({
      id: c.id,
      businessId: c.business_id,
      orderId: c.order_id,
      kind: c.kind,
      status: c.status,
      description: c.description,
      resolution: c.resolution,
      openedAt: iso(c.created_at),
      updatedAt: iso(c.updated_at),
    }));
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const { n } = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM support_cases WHERE opened_by = $1`, [userId]);
    return { casesRetained: n };
  }
}
