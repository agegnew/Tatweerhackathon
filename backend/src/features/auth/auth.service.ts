import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { DevInboxOtpProvider, OtpProvider } from '../../core/integrations/otp/otp-provider';
import { Actor } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { SessionService } from '../../core/security/session.service';
import { UsersService } from '../users/users.service';
import { IdentifierKind, normalizeIdentifier } from './identifier';

export const DEMO_ACCOUNTS = ['visitor', 'visitor2', 'owner1', 'owner2', 'owner3', 'owner4', 'owner5', 'owner6', 'cashier', 'operator'] as const;
export type DemoAccount = (typeof DEMO_ACCOUNTS)[number];

const OTP_TTL_SECONDS = 300;
const RESEND_COOLDOWN_SECONDS = 30;
const MAX_ATTEMPTS = 5;

export type OtpPurpose = 'LOGIN' | 'LINK_IDENTITY' | 'STEP_UP';

/**
 * Purpose-bound passwordless authentication (BE-003, 14-SECURITY §2). Codes are hashed with the challenge id,
 * consumption is atomic under a row lock, attempts/resends are bounded, and responses never reveal whether
 * an account exists. Roles are never taken from the request; they come from membership rows.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
    private readonly otp: OtpProvider,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
  ) {}

  async csrf(actor: Actor, res: Response): Promise<{ csrfToken: string; expiresAt: string }> {
    if (actor.userSession) {
      return { csrfToken: this.crypto.csrfTokenFor(actor.userSession.rawToken), expiresAt: actor.userSession.expiresAt.toISOString() };
    }
    if (actor.guestSession) {
      return { csrfToken: this.crypto.csrfTokenFor(actor.guestSession.rawToken), expiresAt: actor.guestSession.expiresAt.toISOString() };
    }
    if (actor.ip) this.limiter.consume('guest-session', actor.ip, this.config.env.RATE_LIMIT_GUEST_SESSION_PER_IP, 3600);
    const { token, info } = await this.sessions.createGuestSession();
    this.sessions.setGuestCookie(res, token, info.expiresAt);
    actor.guestSession = info;
    return { csrfToken: this.crypto.csrfTokenFor(token), expiresAt: info.expiresAt.toISOString() };
  }

  async requestOtp(actor: Actor, input: { identifier: string; channel: IdentifierKind; purpose: OtpPurpose }) {
    const normalized = normalizeIdentifier(input.channel, input.identifier);
    const identifierHash = this.crypto.hashToken(`${input.channel}:${normalized}`, 'identifier');
    if (input.purpose !== 'LOGIN') {
      if (!actor.user || !actor.userSession) throw Errors.sessionRequired();
      if (input.purpose === 'STEP_UP') {
        const owner = await this.users.findByIdentity(input.channel, normalized);
        if (!owner || owner.userId !== actor.user.id) {
          throw Errors.unprocessable('IDENTITY_NOT_LINKED', 'Step-up must use an identifier already verified on this account');
        }
      }
    }
    this.limiter.consume('otp-request-id', identifierHash, this.config.env.RATE_LIMIT_OTP_REQUEST_PER_IDENTIFIER, 900);
    if (actor.ip) this.limiter.consume('otp-request-ip', actor.ip, this.config.env.RATE_LIMIT_OTP_REQUEST_PER_IP, 900);

    const recent = await this.db.maybeOne<{ age: number }>(
      `SELECT EXTRACT(EPOCH FROM now() - created_at)::int AS age FROM otp_challenges
        WHERE identifier_hash = $1 ORDER BY created_at DESC LIMIT 1`,
      [identifierHash],
    );
    if (recent && recent.age < RESEND_COOLDOWN_SECONDS) throw Errors.rateLimited(RESEND_COOLDOWN_SECONDS - recent.age);

    const id = randomUUID();
    const code = this.crypto.numericCode(6);
    const expiresAt = new Date(Date.now() + OTP_TTL_SECONDS * 1000);
    await this.db.exec(
      `INSERT INTO otp_challenges(id, identifier_hash, destination_encrypted, purpose, initiating_user_id, initiating_session_id,
                                  code_hash, max_attempts, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id,
        identifierHash,
        this.crypto.encrypt(JSON.stringify({ kind: input.channel, value: normalized })),
        input.purpose,
        input.purpose === 'LOGIN' ? null : actor.user!.id,
        input.purpose === 'LOGIN' ? null : actor.userSession!.id,
        this.crypto.hashToken(`${id}:${code}`, 'otp'),
        MAX_ATTEMPTS,
        expiresAt,
      ],
    );
    try {
      const sent = await this.otp.send({ destination: normalized, kind: input.channel, code, purpose: input.purpose, expiresAt });
      await this.db.exec(`UPDATE otp_challenges SET provider_reference = $2, updated_at = now() WHERE id = $1`, [id, sent.providerReference]);
    } catch {
      await this.db.exec(`UPDATE otp_challenges SET consumed_at = now(), updated_at = now() WHERE id = $1`, [id]);
      throw Errors.unavailable('PROVIDER_UNAVAILABLE', 'The verification code could not be sent; try again shortly');
    }
    return { challengeId: id, expiresAt: expiresAt.toISOString(), retryAfterSeconds: RESEND_COOLDOWN_SECONDS };
  }

  async verifyOtp(
    actor: Actor,
    res: Response,
    input: { challengeId: string; code: string; termsVersion?: string; locale?: 'en' | 'ar' },
  ): Promise<string> {
    if (actor.ip) this.limiter.consume('otp-verify-ip', actor.ip, this.config.env.RATE_LIMIT_OTP_VERIFY_PER_IP, 900);
    type Outcome =
      | { ok: false; error: 'INVALID' | 'EXPIRED' | 'EXHAUSTED' }
      | { ok: true; purpose: OtpPurpose; kind: IdentifierKind; normalized: string };

    const outcome = await this.db.transaction<Outcome>(async () => {
      const ch = await this.db.maybeOne(`SELECT * FROM otp_challenges WHERE id = $1 FOR UPDATE`, [input.challengeId]);
      if (!ch) return { ok: false, error: 'INVALID' };
      if (ch.consumed_at || new Date(ch.expires_at).getTime() <= Date.now()) return { ok: false, error: 'EXPIRED' };
      if (ch.attempt_count >= ch.max_attempts) return { ok: false, error: 'EXHAUSTED' };
      if (ch.purpose !== 'LOGIN') {
        // Bound to the initiating session/user: another person's OTP can never elevate this session.
        if (!actor.userSession || actor.userSession.id !== ch.initiating_session_id || actor.user?.id !== ch.initiating_user_id) {
          return { ok: false, error: 'INVALID' };
        }
      }
      const expected = this.crypto.hashToken(`${ch.id}:${input.code}`, 'otp');
      if (!this.crypto.safeEqual(expected, ch.code_hash)) {
        await this.db.exec(`UPDATE otp_challenges SET attempt_count = attempt_count + 1, updated_at = now() WHERE id = $1`, [ch.id]);
        return { ok: false, error: ch.attempt_count + 1 >= ch.max_attempts ? 'EXHAUSTED' : 'INVALID' };
      }
      const dest = JSON.parse(this.crypto.decrypt(ch.destination_encrypted)) as { kind: IdentifierKind; value: string };
      if (ch.purpose === 'LOGIN') {
        const existing = await this.users.findByIdentity(dest.kind, dest.value);
        if (!existing && !input.termsVersion) {
          // Do not consume: the client resubmits the same code with accepted terms.
          throw Errors.unprocessable('TERMS_REQUIRED', 'New accounts must accept the current terms (termsVersion)');
        }
      }
      await this.db.exec(`UPDATE otp_challenges SET consumed_at = now(), updated_at = now() WHERE id = $1`, [ch.id]);
      return { ok: true, purpose: ch.purpose, kind: dest.kind, normalized: dest.value };
    });

    if (!outcome.ok) {
      if (outcome.error === 'EXPIRED') throw Errors.gone('OTP_EXPIRED', 'This code has expired; request a new one');
      if (outcome.error === 'EXHAUSTED') throw Errors.gone('OTP_ATTEMPTS_EXCEEDED', 'Too many incorrect attempts; request a new code');
      throw Errors.badRequest('OTP_INVALID', 'The code is incorrect');
    }

    if (outcome.purpose === 'STEP_UP') {
      const owner = await this.users.findByIdentity(outcome.kind, outcome.normalized);
      if (!owner || owner.userId !== actor.user!.id) throw Errors.forbidden();
      const at = await this.sessions.markAuthenticated(actor.userSession!.id);
      actor.userSession!.authenticatedAt = at;
      return actor.user!.id;
    }
    if (outcome.purpose === 'LINK_IDENTITY') {
      await this.users.linkIdentity(actor.user!.id, outcome.kind, outcome.normalized);
      await this.audit.record({ action: 'user.identity.linked', resourceType: 'user', resourceId: actor.user!.id, detail: { kind: outcome.kind } });
      return actor.user!.id;
    }

    let existing = await this.users.findByIdentity(outcome.kind, outcome.normalized);
    if (existing && existing.status !== 'ACTIVE') throw Errors.forbidden('This account cannot sign in', 'ACCOUNT_UNAVAILABLE');
    if (!existing) {
      const userId = await this.users.createWithIdentity({
        kind: outcome.kind,
        normalized: outcome.normalized,
        termsVersion: input.termsVersion!,
        locale: input.locale ?? 'en',
      });
      existing = { userId, status: 'ACTIVE' };
    }
    if (actor.userSession) await this.sessions.revoke(actor.userSession.id);
    const { token, info } = await this.sessions.createUserSession(existing.userId);
    this.sessions.setUserCookie(res, token, info.expiresAt);
    actor.userSession = info;
    return existing.userId;
  }

  /** Local/demo-only one-tap sign-in for a demo fixture account (see DemoSessionsController). */
  async demoSession(actor: Actor, res: Response, account: DemoAccount): Promise<string> {
    if (!(this.otp instanceof DevInboxOtpProvider) || !this.config.demoEnabled || this.config.isProductionLike) {
      throw Errors.notFound();
    }
    if (actor.ip) this.limiter.consume('demo-session-ip', actor.ip, 120, 900);
    const existing = await this.users.findByIdentity('EMAIL', `${account}@example.invalid`);
    if (!existing || existing.status !== 'ACTIVE') throw Errors.notFound();
    if (actor.userSession) await this.sessions.revoke(actor.userSession.id);
    const { token, info } = await this.sessions.createUserSession(existing.userId);
    this.sessions.setUserCookie(res, token, info.expiresAt);
    actor.userSession = info;
    return existing.userId;
  }

  async logout(actor: Actor, res: Response): Promise<void> {
    if (actor.userSession) await this.sessions.revoke(actor.userSession.id);
    this.sessions.clearUserCookie(res);
  }
}
