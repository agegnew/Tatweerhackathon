import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** BE-036: reports the user filed (not reviewer identities or decisions about other people's content). */
@Injectable()
export class ModerationPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'reportsFiled';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT resource_type, resource_id, reason, status, created_at FROM moderation_reports WHERE reported_by = $1 ORDER BY created_at, id`,
      [userId],
    );
    return rows.map((r) => ({ resourceType: r.resource_type, resourceId: r.resource_id, reason: r.reason, status: r.status, reportedAt: iso(r.created_at) }));
  }
}
