import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { parseIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok, PageQuery } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { caseText } from './support-text';
import { CASE_STATUSES, SupportService } from './support.service';

const Uuid = new ZodPipe(z.uuid());

/** Free text: plain text, card numbers removed, bounded (raw input bounded by the contract maxLength). */
const text = (max: number, min: number) =>
  z
    .string()
    .max(max)
    .transform((s) => caseText(s, max))
    .pipe(z.string().min(min).max(max));

/** CaseInput — the region is never accepted from the client; it is derived from the subject. */
const CaseInput = z
  .strictObject({
    businessId: z.uuid().optional(),
    orderId: z.uuid().optional(),
    kind: text(100, 1),
    description: text(4000, 3),
  })
  .refine((v) => v.businessId !== undefined || v.orderId !== undefined, {
    message: 'businessId or orderId is required',
    path: ['orderId'],
  });

const CaseUpdate = z.strictObject({
  assignedTo: z.uuid().optional(),
  status: z.enum(CASE_STATUSES),
  resolution: text(4000, 3).optional(),
});

@Controller('support-cases')
@RequireUser()
export class SupportCasesController {
  constructor(private readonly support: SupportService) {}

  /** openSupportCase — authenticated related user (own order, or member of the order's/own business). */
  @Post()
  @HttpCode(201)
  @Idempotent('openSupportCase')
  async openSupportCase(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodPipe(CaseInput)) body: z.infer<typeof CaseInput>,
  ) {
    const opened = await this.support.open(actor, body);
    setEtag(res, opened.version);
    return ok(opened.data);
  }

  /** getSupportCase — the opener, or support staff of the case's region (audited); everyone else 404. */
  @Get(':caseId')
  async getSupportCase(@CurrentActor() actor: Actor, @Res({ passthrough: true }) res: Response, @Param('caseId', Uuid) caseId: string) {
    const found = await this.support.get(actor, caseId);
    setEtag(res, found.version);
    return ok(found.data);
  }
}

@Controller('admin/regions/:regionId/support-cases')
@RequireUser()
export class SupportAdminController {
  constructor(private readonly support: SupportService) {}

  /** listRegionalSupportCases — region.support.read; active cases, oldest first, minimized for triage. */
  @Get()
  async listRegionalSupportCases(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.support.listRegional(actor, regionId, page);
    return list(items, nextCursor);
  }

  /**
   * updateSupportCase — region.support.manage. If-Match is optional (the contract does not declare the
   * header) but a stale one is rejected with 412; the case row is locked and transitions are validated.
   */
  @Patch(':caseId')
  async updateSupportCase(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Param('regionId', Uuid) regionId: string,
    @Param('caseId', Uuid) caseId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(CaseUpdate)) body: z.infer<typeof CaseUpdate>,
  ) {
    const updated = await this.support.update(actor, regionId, caseId, parseIfMatch(ifMatch), body);
    setEtag(res, updated.version);
    return ok(updated.data);
  }
}
