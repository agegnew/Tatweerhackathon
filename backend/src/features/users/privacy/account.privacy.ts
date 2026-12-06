import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../../core/privacy/personal-data.registry';

export const ANONYMIZED_DISPLAY_NAME = 'Deleted user';

/**
 * Account profile and verified identifiers (users, user_identities). Runs LAST on erase so earlier contributors
 * can still resolve the user's identifiers (e.g. OTP challenge lookups by identifier hash).
 */
@Injectable()
export class AccountPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'account';
  readonly order = 1000;

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const u = await this.db.one(`SELECT id, display_name, locale, status, terms_version, terms_accepted_at, created_at FROM users WHERE id = $1`, [
      userId,
    ]);
    const identities = await this.db.query(
      `SELECT kind, normalized_identifier, verified_at FROM user_identities WHERE user_id = $1 ORDER BY kind, verified_at`,
      [userId],
    );
    return {
      id: u.id,
      displayName: u.display_name,
      locale: u.locale,
      status: u.status,
      termsVersion: u.terms_version,
      termsAcceptedAt: iso(u.terms_accepted_at),
      createdAt: iso(u.created_at),
      verifiedIdentifiers: identities.map((i) => ({ kind: i.kind, identifier: i.normalized_identifier, verifiedAt: iso(i.verified_at) })),
    };
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const identities = await this.db.exec(`DELETE FROM user_identities WHERE user_id = $1`, [userId]);
    // Replay bodies of the user's own idempotent requests can echo personal data.
    const replays = await this.db.exec(`DELETE FROM idempotency_records WHERE actor_scope = $1`, [`user:${userId}`]);
    await this.db.exec(`UPDATE users SET display_name = $2, updated_at = now() WHERE id = $1`, [userId, ANONYMIZED_DISPLAY_NAME]);
    return { identifiersDeleted: identities.rowCount, replayRecordsDeleted: replays.rowCount, profileAnonymized: 1 };
  }
}

export function iso(v: unknown): string | null {
  return v ? new Date(v as string).toISOString() : null;
}
