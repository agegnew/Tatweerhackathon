import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok, PageQuery } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { ModerationService } from './moderation.service';

const Uuid = new ZodPipe(z.uuid());
const ModerationInput = z.strictObject({
  resourceType: z.enum(['BUSINESS', 'PRODUCT', 'POST', 'REVIEW', 'EVENT']),
  resourceId: z.uuid(),
  reason: z.string().trim().min(3).max(2000),
});
const ModerationDecision = z.strictObject({
  action: z.enum(['HIDE', 'RESTORE', 'DISMISS']),
  reason: z.string().trim().min(3).max(2000),
});

@Controller('reports')
@RequireUser()
export class ReportsController {
  constructor(private readonly moderation: ModerationService) {}

  /** reportContent — authenticated user; visible content only; never hides content by itself. */
  @Post()
  @HttpCode(201)
  @Idempotent('reportContent')
  async reportContent(@CurrentActor() actor: Actor, @Body(new ZodPipe(ModerationInput)) body: z.infer<typeof ModerationInput>) {
    return ok(await this.moderation.report(actor, body));
  }
}

@Controller('admin/regions/:regionId/moderation')
@RequireUser()
export class ModerationAdminController {
  constructor(private readonly moderation: ModerationService) {}

  /** listModerationQueue — region.content.moderate; OPEN and APPEALED reports, oldest first. */
  @Get()
  async listModerationQueue(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.moderation.queue(actor, regionId, page);
    return list(items, nextCursor);
  }

  /** getModerationCase — region.content.moderate */
  @Get(':reportId')
  async getModerationCase(@CurrentActor() actor: Actor, @Param('regionId', Uuid) regionId: string, @Param('reportId', Uuid) reportId: string) {
    return ok(await this.moderation.getCase(actor, regionId, reportId));
  }

  /** moderateContent — region.content.moderate; policy reason, unaffiliated moderator, audited. */
  @Post(':reportId/decision')
  @HttpCode(201)
  @Idempotent('moderateContent')
  async moderateContent(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('reportId', Uuid) reportId: string,
    @Body(new ZodPipe(ModerationDecision)) body: z.infer<typeof ModerationDecision>,
  ) {
    return ok(await this.moderation.decide(actor, regionId, reportId, body));
  }
}
