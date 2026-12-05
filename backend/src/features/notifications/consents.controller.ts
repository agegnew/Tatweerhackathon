import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser, SkipCsrf } from '../../core/security/decorators';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { ConsentsService } from './consents.service';
import { CHANNELS, ListQuery, PURPOSES } from './model';

/**
 * OpenAPI #ConsentInput. Exactly one sender: MERCHANT_MARKETING ⇒ businessId only; REGION_MARKETING ⇒
 * regionId only. `granted:false` records an explicit withdrawal (the published schema pins `granted` to
 * `true` through a shared YAML anchor; withdrawal through /me/consents is required by BE-026/FE-030).
 */
const ConsentInput = z
  .strictObject({
    businessId: z.uuid().optional(),
    regionId: z.uuid().optional(),
    channel: z.enum(CHANNELS),
    purpose: z.enum(PURPOSES),
    granted: z.boolean(),
    policyVersion: z.string().trim().min(1).max(100),
    source: z.string().trim().min(1).max(100),
  })
  .superRefine((v, ctx) => {
    if (v.purpose === 'MERCHANT_MARKETING' && (!v.businessId || v.regionId)) {
      ctx.addIssue({ code: 'custom', path: ['businessId'], message: 'MERCHANT_MARKETING requires exactly businessId (and no regionId)' });
    }
    if (v.purpose === 'REGION_MARKETING' && (!v.regionId || v.businessId)) {
      ctx.addIssue({ code: 'custom', path: ['regionId'], message: 'REGION_MARKETING requires exactly regionId (and no businessId)' });
    }
  });

/** /me/consents — the customer's own explicit communication choices (permission: self). */
@Controller('me/consents')
@RequireUser()
export class ConsentsController {
  constructor(private readonly consents: ConsentsService) {}

  @Get()
  async listConsents(@CurrentActor() actor: Actor, @Query(new ZodPipe(ListQuery)) query: z.infer<typeof ListQuery>) {
    const page = await this.consents.list(actor.user!.id, query);
    return list(page.items, page.nextCursor);
  }

  @Put()
  @HttpCode(200)
  async setConsent(@CurrentActor() actor: Actor, @Body(new ZodPipe(ConsentInput)) body: z.infer<typeof ConsentInput>) {
    return ok(await this.consents.set(actor.user!.id, body));
  }
}

/**
 * POST /unsubscribe/{token} — no login, no browser session: the signed token is the only authority
 * (`security: []`, no CSRF header in the contract), so CSRF is skipped. Safe to repeat; transactional
 * delivery is unaffected.
 */
@Controller('unsubscribe')
export class UnsubscribeController {
  constructor(
    private readonly consents: ConsentsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post(':token')
  @SkipCsrf()
  @HttpCode(200)
  async unsubscribe(@CurrentActor() actor: Actor, @Param('token', new ZodPipe(z.string().min(1).max(512))) token: string) {
    if (actor.ip) this.limiter.consume('unsubscribe-ip', actor.ip, 60, 900);
    await this.consents.unsubscribeWithToken(token);
    return ok({ accepted: true as const });
  }
}
