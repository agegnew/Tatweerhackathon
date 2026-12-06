import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppConfig } from '../config/app-config';
import { Errors } from '../http/errors';
import { RequestContext } from '../http/request-context';
import { Actor, RequestWithActor } from './actor';
import { CryptoService } from './crypto.service';
import { AUTH_REQUIREMENT, AuthRequirement, RECENT_AUTH, SKIP_CSRF } from './decorators';
import { GUEST_COOKIE, SessionService, USER_COOKIE } from './session.service';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Global guard: resolves user/guest sessions from cookies, enforces CSRF on browser mutations and
 * applies @RequireUser/@RequireActor/@RecentAuth. Resource-scoped permission checks happen in services.
 */
@Injectable()
export class SecurityGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly crypto: CryptoService,
    private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<RequestWithActor>();
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const actor: Actor = {
      requestId: req.requestId ?? RequestContext.requestId(),
      ip: req.ip,
      userSession: null,
      guestSession: null,
      user: null,
    };

    const userToken = cookies[USER_COOKIE];
    if (userToken && userToken.length <= 128) {
      const resolved = await this.sessions.resolveUserSession(userToken);
      if (resolved) {
        actor.userSession = resolved.session;
        actor.user = resolved.user;
        const rc = RequestContext.current();
        if (rc) rc.userId = resolved.user.id;
      }
    }
    const guestToken = cookies[GUEST_COOKIE];
    if (guestToken && guestToken.length <= 128) actor.guestSession = await this.sessions.resolveGuestSession(guestToken);
    req.actor = actor;

    const handler = ctx.getHandler();
    const cls = ctx.getClass();
    const skipCsrf = this.reflector.getAllAndOverride<boolean>(SKIP_CSRF, [handler, cls]);
    if (MUTATING.has(req.method) && !skipCsrf) this.checkCsrf(req.header('x-csrf-token'), actor);

    const recent = this.reflector.getAllAndOverride<boolean>(RECENT_AUTH, [handler, cls]);
    const requirement = this.reflector.getAllAndOverride<AuthRequirement | undefined>(AUTH_REQUIREMENT, [handler, cls]);
    if (requirement === 'user' || recent) {
      if (!actor.user) throw userToken ? Errors.sessionExpired() : Errors.sessionRequired();
    } else if (requirement === 'actor') {
      if (!actor.user && !actor.guestSession) throw Errors.sessionRequired();
    }
    if (recent) {
      const at = actor.userSession?.authenticatedAt;
      if (!at || Date.now() - at.getTime() > this.config.env.RECENT_AUTH_SECONDS * 1000) throw Errors.recentAuthRequired();
    }
    return true;
  }

  private checkCsrf(header: string | undefined, actor: Actor): void {
    if (!header || header.length > 256) throw Errors.csrf();
    // Bound to the session that authorizes the request: a valid user session wins over any guest cookie, so a
    // planted guest cookie can never mint a token accepted for the victim's user-authenticated request.
    const authority = actor.userSession?.rawToken ?? actor.guestSession?.rawToken;
    if (!authority || !this.crypto.safeEqual(this.crypto.csrfTokenFor(authority), header)) throw Errors.csrf();
  }
}
