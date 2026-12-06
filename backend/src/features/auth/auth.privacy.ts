import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts, RetentionPolicy } from '../../core/privacy/personal-data.registry';
import { CryptoService } from '../../core/security/crypto.service';
import { SessionService } from '../../core/security/session.service';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of sign-in data: sessions (hashes only) and OTP challenges (encrypted destination, hashed code).
 * Runs early on erase, while the account's identifiers still exist to derive OTP identifier hashes.
 */
@Injectable()
export class AuthPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'signIn';
  readonly order = 10;

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
    private readonly sessions: SessionService,
    private readonly crypto: CryptoService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Session metadata only — never token or CSRF hashes. */
  async export(userId: string) {
    const rows = await this.db.query(
      `SELECT created_at, last_seen_at, expires_at, revoked_at FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [userId],
    );
    return {
      sessions: rows.map((s) => ({ createdAt: iso(s.created_at), lastSeenAt: iso(s.last_seen_at), expiresAt: iso(s.expires_at), revokedAt: iso(s.revoked_at) })),
    };
  }

  async restrict(userId: string): Promise<PrivacyCounts> {
    const { n } = await this.db.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [userId],
    );
    await this.sessions.revokeAllForUser(userId);
    return { sessionsRevoked: n };
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    await this.sessions.revokeAllForUser(userId);
    const identities = await this.db.query<{ kind: string; normalized_identifier: string }>(
      `SELECT kind, normalized_identifier FROM user_identities WHERE user_id = $1`,
      [userId],
    );
    const hashes = identities.map((i) => this.crypto.hashToken(`${i.kind}:${i.normalized_identifier}`, 'identifier'));
    const otps = await this.db.exec(`DELETE FROM otp_challenges WHERE initiating_user_id = $1 OR identifier_hash = ANY($2::text[])`, [
      userId,
      hashes,
    ]);
    return { verificationChallengesDeleted: otps.rowCount };
  }

  async sweep(policy: RetentionPolicy): Promise<PrivacyCounts> {
    const otps = await this.db.exec(
      `DELETE FROM otp_challenges WHERE id IN (
         SELECT id FROM otp_challenges WHERE expires_at < now() - make_interval(days => $1) LIMIT 10000)`,
      [policy.otpDays],
    );
    return { verificationChallengesExpired: otps.rowCount };
  }
}
