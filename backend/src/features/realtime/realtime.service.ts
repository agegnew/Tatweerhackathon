import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { JobRegistry } from '../../core/jobs/job-registry';
import { Actor, actorScope } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { CheckoutsService } from '../airpay/checkouts.service';
import { AccessService, isUuid } from '../memberships/access.service';

export type RealtimeResource = 'CHECKOUT' | 'ORDER' | 'PASSPORT';
export const REALTIME_TICKET_TTL_SECONDS = 60;
export const REALTIME_TICKET_PURPOSE = 'realtime-ticket';
export const REALTIME_PURGE_JOB = 'realtime.purge-tickets';

export interface RealtimeGrant {
  resourceType: RealtimeResource;
  resourceId: string;
  userId: string | null;
  guestSessionId: string | null;
}

/**
 * Realtime connection tickets (BE-013, 12-API-SPECIFICATION §8). Owns `realtime_tickets`.
 *
 * A ticket is a short-lived (60 s), single-use, high-entropy secret scoped to ONE resource the caller can read now:
 * a checkout bound to the caller (or visible to branch staff with checkout.read), an order owned by the caller (or
 * visible with orders.read) or the caller's own passport. Only its keyed hash is stored. `consume` re-authorizes at
 * connection time so revoked access never opens a room. Socket messages only accelerate the UI: REST status reads stay
 * authoritative and sufficient (no WebSocket gateway is bundled; a gateway calls `consume` on connect).
 *
 * Documented read-only cross-feature reads: `orders` (owner/branch) and `passports` (owner) for authorization.
 */
@Injectable()
export class RealtimeService implements OnModuleInit {
  constructor(
    private readonly db: Db,
    private readonly crypto: CryptoService,
    private readonly access: AccessService,
    private readonly checkouts: CheckoutsService,
    private readonly jobs: JobRegistry,
    private readonly limiter: RateLimiter,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: REALTIME_PURGE_JOB, intervalMs: 15 * 60_000, run: async () => void (await this.purgeExpired()) });
  }

  /** createRealtimeTicket. Unreadable or unknown resources are indistinguishable (404). */
  async issue(actor: Actor, resourceType: RealtimeResource, resourceId: string): Promise<{ ticket: string; expiresAt: string }> {
    const scope = actorScope(actor);
    if (!scope) throw Errors.sessionRequired();
    this.limiter.consume('realtime-ticket', scope, 60, 60);
    if (!(await this.canRead(actor, resourceType, resourceId))) throw Errors.notFound('Resource not found');
    const ticket = this.crypto.randomToken();
    const expiresAt = new Date(Date.now() + REALTIME_TICKET_TTL_SECONDS * 1000);
    await this.db.exec(
      `INSERT INTO realtime_tickets(token_hash, resource_type, resource_id, user_id, guest_session_id, expires_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [this.crypto.hashToken(ticket, REALTIME_TICKET_PURPOSE), resourceType, resourceId, actor.user?.id ?? null, actor.user ? null : actor.guestSession!.id, expiresAt],
    );
    return { ticket, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Single-use consumption at socket connect: atomically marks the ticket consumed, then re-checks that the bound
   * identity can still read the resource. Returns null for unknown, expired, reused or no-longer-authorized tickets.
   */
  async consume(ticket: string): Promise<RealtimeGrant | null> {
    if (!ticket || ticket.length > 1000) return null;
    const row = await this.db.maybeOne(
      `UPDATE realtime_tickets SET consumed_at = now(), updated_at = now()
        WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > now()
        RETURNING resource_type, resource_id, user_id, guest_session_id`,
      [this.crypto.hashToken(ticket, REALTIME_TICKET_PURPOSE)],
    );
    if (!row) return null;
    const grant: RealtimeGrant = { resourceType: row.resource_type, resourceId: row.resource_id, userId: row.user_id, guestSessionId: row.guest_session_id };
    const actor = await this.actorFor(grant);
    if (!actor || !(await this.canRead(actor, grant.resourceType, grant.resourceId))) return null;
    return grant;
  }

  async purgeExpired(): Promise<number> {
    const r = await this.db.exec(`DELETE FROM realtime_tickets WHERE expires_at < now() - interval '1 hour'`);
    return r.rowCount;
  }

  private async canRead(actor: Actor, type: RealtimeResource, id: string): Promise<boolean> {
    if (!isUuid(id)) return false;
    if (type === 'CHECKOUT') {
      const c = await this.db.maybeOne(`SELECT * FROM checkouts WHERE id = $1`, [id]);
      if (!c) return false;
      return this.checkouts.isBoundPayer(actor, c) || !!(await this.checkouts.merchantAccess(actor, c, 'checkout.read'));
    }
    if (type === 'ORDER') {
      const o = await this.db.maybeOne(`SELECT business_id, branch_id, customer_user_id, guest_session_id FROM orders WHERE id = $1`, [id]);
      if (!o) return false;
      if (actor.user && o.customer_user_id === actor.user.id) return true;
      if (!o.customer_user_id && actor.guestSession && o.guest_session_id === actor.guestSession.id) return true;
      if (!actor.user) return false;
      const access = await this.access.businessPermission(actor, o.business_id, 'orders.read');
      return !!access && this.access.coversBranch(access, o.branch_id);
    }
    if (!actor.user) return false;
    const p = await this.db.maybeOne(`SELECT 1 FROM passports WHERE id = $1 AND user_id = $2`, [id, actor.user.id]);
    return !!p;
  }

  /** Rebuilds a minimal actor for re-authorization at connect time (session state is re-validated by the gateway). */
  private async actorFor(grant: RealtimeGrant): Promise<Actor | null> {
    const base: Actor = { requestId: 'realtime', userSession: null, guestSession: null, user: null };
    if (grant.userId) {
      const u = await this.db.maybeOne(`SELECT id, display_name, locale, status FROM users WHERE id = $1 AND status = 'ACTIVE'`, [grant.userId]);
      if (!u) return null;
      return { ...base, user: { id: u.id, displayName: u.display_name ?? '', locale: u.locale === 'ar' ? 'ar' : 'en', status: u.status } };
    }
    const g = await this.db.maybeOne(`SELECT id, expires_at FROM sessions WHERE id = $1 AND revoked_at IS NULL AND expires_at > now()`, [grant.guestSessionId]);
    if (!g) return null;
    return { ...base, guestSession: { id: g.id, expiresAt: new Date(g.expires_at), rawToken: '' } };
  }
}
