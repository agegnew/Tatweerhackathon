import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { Errors } from '../http/errors';

export interface UserSessionInfo {
  id: string;
  userId: string;
  authenticatedAt: Date | null;
  expiresAt: Date;
  /** Raw cookie token, kept only in memory for CSRF derivation. */
  rawToken: string;
}

export interface GuestSessionInfo {
  id: string;
  expiresAt: Date;
  rawToken: string;
}

export interface ActorUser {
  id: string;
  displayName: string;
  locale: 'en' | 'ar';
  status: string;
}

/** Who is calling. Roles are never part of the actor: they are resolved per scope from membership rows. */
export interface Actor {
  requestId: string;
  ip?: string;
  userSession: UserSessionInfo | null;
  guestSession: GuestSessionInfo | null;
  user: ActorUser | null;
}

export type RequestWithActor = Request & { actor?: Actor; requestId?: string };

export const CurrentActor = createParamDecorator((_data: unknown, ctx: ExecutionContext): Actor => {
  const req = ctx.switchToHttp().getRequest<RequestWithActor>();
  if (!req.actor) throw new Error('Actor not resolved; SecurityGuard must run first');
  return req.actor;
});

/** Returns the authenticated user id or throws 401 SESSION_REQUIRED. */
export function requireUserId(actor: Actor): string {
  if (!actor.user) throw Errors.sessionRequired();
  return actor.user.id;
}

/** Throws 401 RECENT_AUTH_REQUIRED unless the session verified an OTP within `maxAgeSeconds`. */
export function requireRecentAuth(actor: Actor, maxAgeSeconds: number): void {
  requireUserId(actor);
  const at = actor.userSession?.authenticatedAt;
  if (!at || Date.now() - at.getTime() > maxAgeSeconds * 1000) throw Errors.recentAuthRequired();
}

/** Stable scope key for idempotency and guest binding: user id, else guest session id. */
export function actorScope(actor: Actor): string | null {
  if (actor.user) return `user:${actor.user.id}`;
  if (actor.guestSession) return `guest:${actor.guestSession.id}`;
  return null;
}
