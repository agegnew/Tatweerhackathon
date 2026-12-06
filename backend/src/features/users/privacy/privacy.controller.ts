import { Body, Controller, Get, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Idempotent } from '../../../core/http/idempotency';
import { ok } from '../../../core/http/pagination';
import { ZodPipe } from '../../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../../core/security/actor';
import { RecentAuth, RequireUser } from '../../../core/security/decorators';
import { SessionService } from '../../../core/security/session.service';
import { PrivacyRequestsService } from './privacy-requests.service';

const Uuid = new ZodPipe(z.uuid());
const PrivacyInput = z.strictObject({ kind: z.enum(['EXPORT', 'DELETE']) });

@Controller('me/privacy-requests')
@RequireUser()
export class PrivacyRequestsController {
  constructor(
    private readonly privacy: PrivacyRequestsService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * requestPrivacyAction — own export or deletion; needs a recent OTP (step-up). A deletion signs the account out
   * everywhere at once (stage 1); `reference` is the privacy request id. Retrying returns the open request.
   */
  @Post()
  @HttpCode(202)
  @RecentAuth()
  @Idempotent('requestPrivacyAction')
  async requestPrivacyAction(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodPipe(PrivacyInput)) body: z.infer<typeof PrivacyInput>,
  ) {
    const { id } = await this.privacy.request(actor.user!.id, body.kind);
    if (body.kind === 'DELETE') this.sessions.clearUserCookie(res);
    return ok({ accepted: true, reference: id });
  }

  /** Contract addition (BE-036): own requests, newest first (max 20). */
  @Get()
  async listPrivacyRequests(@CurrentActor() actor: Actor) {
    return ok(await this.privacy.list(actor.user!.id));
  }

  /** Contract addition (BE-036): status of one own request; others' requests are 404. */
  @Get(':requestId')
  async getPrivacyRequest(@CurrentActor() actor: Actor, @Param('requestId', Uuid) requestId: string) {
    return ok(await this.privacy.get(actor.user!.id, requestId));
  }

  /** Contract addition (BE-036): download a completed export (recent OTP required; audited; 410 after its TTL). */
  @Get(':requestId/export')
  @RecentAuth()
  @Header('Cache-Control', 'no-store')
  async downloadPrivacyExport(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Param('requestId', Uuid) requestId: string,
  ) {
    const document = await this.privacy.downloadExport(actor.user!.id, requestId);
    res.setHeader('Content-Disposition', `attachment; filename="liwa-data-export-${requestId}.json"`);
    return document;
  }
}
