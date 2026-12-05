import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';

export interface UserDto {
  id: string;
  displayName: string;
  locale: 'en' | 'ar';
  verifiedChannels: Array<'PHONE' | 'EMAIL'>;
  stepUpExpiresAt?: string;
}

/** Owns users and user_identities. Credentials never leave the auth feature. */
@Injectable()
export class UsersService {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
  ) {}

  async findByIdentity(kind: 'PHONE' | 'EMAIL', normalized: string): Promise<{ userId: string; status: string } | null> {
    const row = await this.db.maybeOne(
      `SELECT u.id, u.status FROM user_identities i JOIN users u ON u.id = i.user_id
        WHERE i.kind = $1 AND i.normalized_identifier = $2`,
      [kind, normalized],
    );
    return row ? { userId: row.id, status: row.status } : null;
  }

  async createWithIdentity(input: {
    kind: 'PHONE' | 'EMAIL';
    normalized: string;
    termsVersion: string;
    locale: 'en' | 'ar';
  }): Promise<string> {
    return this.db.transaction(async () => {
      const user = await this.db.one<{ id: string }>(
        `INSERT INTO users(display_name, locale, terms_version, terms_accepted_at) VALUES ($1,$2,$3, now()) RETURNING id`,
        [input.locale === 'ar' ? 'زائر ليوا' : 'Liwa visitor', input.locale, input.termsVersion],
      );
      await this.db.exec(
        `INSERT INTO user_identities(user_id, kind, normalized_identifier, verified_at) VALUES ($1,$2,$3, now())`,
        [user.id, input.kind, input.normalized],
      );
      return user.id;
    });
  }

  async linkIdentity(userId: string, kind: 'PHONE' | 'EMAIL', normalized: string): Promise<void> {
    const existing = await this.findByIdentity(kind, normalized);
    if (existing && existing.userId !== userId) {
      // Never merge accounts automatically (12-API §2); conflicting identities go to controlled recovery.
      throw Errors.conflict('IDENTITY_CONFLICT', 'This identifier belongs to another account; contact support for recovery');
    }
    if (existing) return;
    await this.db.exec(
      `INSERT INTO user_identities(user_id, kind, normalized_identifier, verified_at) VALUES ($1,$2,$3, now())`,
      [userId, kind, normalized],
    );
  }

  async getDto(userId: string, actor?: Actor): Promise<UserDto> {
    const user = await this.db.maybeOne(`SELECT id, display_name, locale FROM users WHERE id = $1`, [userId]);
    if (!user) throw Errors.notFound();
    const channels = await this.db.query<{ kind: 'PHONE' | 'EMAIL' }>(
      `SELECT DISTINCT kind FROM user_identities WHERE user_id = $1 ORDER BY kind`,
      [userId],
    );
    const dto: UserDto = {
      id: user.id,
      displayName: user.display_name,
      locale: user.locale,
      verifiedChannels: channels.map((c) => c.kind),
    };
    const at = actor?.userSession?.userId === userId ? actor.userSession.authenticatedAt : null;
    if (at) {
      const expires = new Date(new Date(at).getTime() + this.config.env.RECENT_AUTH_SECONDS * 1000);
      if (expires.getTime() > Date.now()) dto.stepUpExpiresAt = expires.toISOString();
    }
    return dto;
  }

  async updateProfile(userId: string, patch: { displayName?: string; locale?: 'en' | 'ar' }): Promise<void> {
    await this.db.exec(
      `UPDATE users SET display_name = COALESCE($2, display_name), locale = COALESCE($3, locale), updated_at = now() WHERE id = $1`,
      [userId, patch.displayName?.trim() ?? null, patch.locale ?? null],
    );
  }
}
