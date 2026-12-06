import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** BE-036 share of challenges: progress is exported; it is derived from retained stamps and holds no identifiers. */
@Injectable()
export class ChallengesPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'challenges';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT cp.challenge_id, c.title_en, cp.qualifying_count, cp.completed_at, cp.updated_at
         FROM challenge_progress cp JOIN challenges c ON c.id = cp.challenge_id
        WHERE cp.user_id = $1 ORDER BY cp.created_at, cp.id`,
      [userId],
    );
    return rows.map((r) => ({
      challengeId: r.challenge_id,
      title: r.title_en,
      qualifyingCount: r.qualifying_count,
      completedAt: iso(r.completed_at),
      updatedAt: iso(r.updated_at),
    }));
  }
}
