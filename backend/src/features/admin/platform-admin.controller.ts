import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RecentAuth, RequireUser } from '../../core/security/decorators';
import { PlatformAdminService } from './platform-admin.service';

const Uuid = new ZodPipe(z.uuid());
const RegionInput = z.strictObject({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lower-case letters, digits and single hyphens'),
  name: z.strictObject({ en: z.string().trim().min(1).max(4000), ar: z.string().trim().max(4000).optional() }),
  timezone: z.string().trim().min(1).max(100),
  currency: z.literal('AED'),
});
const GrantsQuery = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const RegionGrantInput = z.strictObject({
  userId: z.uuid(),
  role: z.enum(['COMMUNITY_ADMIN', 'REVIEWER', 'SUPPORT', 'ANALYST']),
  permissions: z.array(z.string().max(100)).max(50),
  reason: z.string().trim().min(3).max(1000),
});
const RevokeInput = z.strictObject({ reason: z.string().trim().min(3).max(1000) });

/** Platform administration: regions and regional admin grants (03 §5; BE-004/BE-035). */
@Controller('admin/platform/regions')
@RequireUser()
export class PlatformAdminController {
  constructor(private readonly platform: PlatformAdminService) {}

  /** createRegion — platform.regions.manage + recent authentication. */
  @Post()
  @HttpCode(201)
  @RecentAuth()
  @Idempotent('createRegion')
  async createRegion(@CurrentActor() actor: Actor, @Body(new ZodPipe(RegionInput)) body: z.infer<typeof RegionInput>) {
    return ok(await this.platform.createRegion(actor, body));
  }

  /** listRegionalGrants — platform.identity.manage. */
  @Get(':regionId/memberships')
  async listRegionalGrants(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Query(new ZodPipe(GrantsQuery)) query: z.infer<typeof GrantsQuery>,
  ) {
    const page = await this.platform.listGrants(actor, regionId, query);
    return list(page.items, page.nextCursor);
  }

  /** assignRegionalGrant — platform.identity.manage + recent authentication. */
  @Post(':regionId/memberships')
  @HttpCode(201)
  @RecentAuth()
  @Idempotent('assignRegionalGrant')
  async assignRegionalGrant(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Body(new ZodPipe(RegionGrantInput)) body: z.infer<typeof RegionGrantInput>,
  ) {
    return ok(await this.platform.assignGrant(actor, regionId, body));
  }

  /** revokeRegionalGrant — platform.identity.manage + recent authentication; audited reason in the body. */
  @Delete(':regionId/memberships/:userId')
  @HttpCode(200)
  @RecentAuth()
  async revokeRegionalGrant(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('userId', Uuid) userId: string,
    @Body(new ZodPipe(RevokeInput)) body: z.infer<typeof RevokeInput>,
  ) {
    return ok(await this.platform.revokeGrant(actor, regionId, userId, body.reason));
  }
}
