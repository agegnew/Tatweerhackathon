import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { AppConfig } from '../config/app-config';
import { Db } from '../database/db';
import { ActorUser, GuestSessionInfo, UserSessionInfo } from './actor';
import { CryptoService } from './crypto.service';

export const USER_COOKIE = 'liwa_session';
export const GUEST_COOKIE = 'liwa_guest';

/**
 * Opaque server-side sessions (09-SYSTEM-ARCHITECTURE §6). Cookies hold a random token; the database
 * holds only its keyed hash. Guest sessions are distinct and never carry account permissions.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly config: AppConfig,
  ) {}

  async createGuestSession(): Promise<{ token: string; info: GuestSessionInfo }> {
    const token = this.crypto.randomToken();
    const expiresAt = new Date(Date.now() + this.config.env.GUEST_SESSION_TTL_HOURS * 3600_000);
    const row = await this.db.one<{ id: string }>(
      `INSERT INTO sessions(token_hash, session_kind, csrf_secret_hash, expires_at)
       VALUES ($1,'GUEST',$2,$3) RETURNING id`,
      [this.crypto.hashToken(token, 'session'), this.crypto.sha256Hex(this.crypto.csrfTokenFor(token)), expiresAt],
    );
    return { token, info: { id: row.id, expiresAt, rawToken: token } };
  }

  async createUserSession(userId: string): Promise<{ token: string; info: UserSessionInfo }> {
    const token = this.crypto.randomToken();
    const expiresAt = new Date(Date.now() + this.config.env.USER_SESSION_TTL_DAYS * 86400_000);
    const row = await this.db.one<{ id: string; authenticated_at: Date }>(
      `INSERT INTO sessions(user_id, token_hash, session_kind, csrf_secret_hash, expires_at, authenticated_at)
       VALUES ($1,$2,'USER',$3,$4, now()) RETURNING id, authenticated_at`,
      [userId, this.crypto.hashToken(token, 'session'), this.crypto.sha256Hex(this.crypto.csrfTokenFor(token)), expiresAt],
    );
    return { token, info: { id: row.id, userId, authenticatedAt: row.authenticated_at, expiresAt, rawToken: token } };
  }

  async resolveUserSession(token: string): Promise<{ session: UserSessionInfo; user: ActorUser } | null> {
    const row = await this.db.maybeOne(
      `SELECT s.id, s.user_id, s.authenticated_at, s.expires_at, s.last_seen_at,
              u.display_name, u.locale, u.status
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.session_kind = 'USER' AND s.revoked_at IS NULL AND s.expires_at > now()`,
      [this.crypto.hashToken(token, 'session')],
    );
    if (!row || row.status !== 'ACTIVE') return null;
    if (Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60_000) {
      await this.db.exec('UPDATE sessions SET last_seen_at = now(), updated_at = now() WHERE id = $1', [row.id]);
    }
    return {
      session: { id: row.id, userId: row.user_id, authenticatedAt: row.authenticated_at, expiresAt: row.expires_at, rawToken: token },
      user: { id: row.user_id, displayName: row.display_name, locale: row.locale, status: row.status },
    };
  }

  async resolveGuestSession(token: string): Promise<GuestSessionInfo | null> {
    const row = await this.db.maybeOne(
      `SELECT id, expires_at FROM sessions
        WHERE token_hash = $1 AND session_kind = 'GUEST' AND revoked_at IS NULL AND expires_at > now()`,
      [this.crypto.hashToken(token, 'session')],
    );
    return row ? { id: row.id, expiresAt: row.expires_at, rawToken: token } : null;
  }

  async markAuthenticated(sessionId: string): Promise<Date> {
    const row = await this.db.one<{ authenticated_at: Date }>(
      `UPDATE sessions SET authenticated_at = now(), updated_at = now() WHERE id = $1 AND session_kind='USER' RETURNING authenticated_at`,
      [sessionId],
    );
    return row.authenticated_at;
  }

  async revoke(sessionId: string): Promise<void> {
    await this.db.exec('UPDATE sessions SET revoked_at = now(), updated_at = now() WHERE id = $1 AND revoked_at IS NULL', [sessionId]);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.db.exec('UPDATE sessions SET revoked_at = now(), updated_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
  }

  setUserCookie(res: Response, token: string, expiresAt: Date): void {
    res.cookie(USER_COOKIE, token, this.cookieOptions(expiresAt));
  }

  setGuestCookie(res: Response, token: string, expiresAt: Date): void {
    res.cookie(GUEST_COOKIE, token, this.cookieOptions(expiresAt));
  }

  clearUserCookie(res: Response): void {
    res.clearCookie(USER_COOKIE, { ...this.cookieOptions(new Date(0)), expires: undefined });
  }

  private cookieOptions(expiresAt: Date) {
    return {
      httpOnly: true,
      secure: this.config.env.COOKIE_SECURE,
      sameSite: 'lax' as const,
      path: '/',
      expires: expiresAt,
    };
  }
}
