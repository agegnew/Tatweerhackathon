import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok, PageQuery } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { AdminService } from './admin.service';

const Uuid = new ZodPipe(z.uuid());
const VerificationDecision = z.strictObject({
  decision: z.enum(['APPROVED', 'REJECTED', 'NEEDS_INFORMATION']),
  reason: z.string().trim().min(3).max(2000),
});
const ReasonInput = z.strictObject({ reason: z.string().trim().min(3).max(2000) });

@Controller('admin/regions/:regionId')
@RequireUser()
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** listPendingVerifications — region.businesses.verify */
  @Get('verifications')
  async listPendingVerifications(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.admin.listPendingVerifications(actor, regionId, page);
    return list(items, nextCursor);
  }

  /** getVerificationEvidence — region.businesses.verify; private evidence references of that region only. */
  @Get('verifications/:verificationId')
  async getVerificationEvidence(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('verificationId', Uuid) verificationId: string,
  ) {
    return ok(await this.admin.getVerificationEvidence(actor, regionId, verificationId));
  }

  /** decideVerification — region.businesses.verify; reasoned, audited, no affiliated reviewer. */
  @Post('businesses/:businessId/verification')
  @HttpCode(201)
  @Idempotent('decideVerification')
  async decideVerification(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('businessId', Uuid) businessId: string,
    @Body(new ZodPipe(VerificationDecision)) body: z.infer<typeof VerificationDecision>,
  ) {
    return ok(await this.admin.decideVerification(actor, regionId, businessId, body));
  }

  /** suspendBusiness — region.businesses.suspend */
  @Post('businesses/:businessId/suspend')
  @HttpCode(201)
  @Idempotent('suspendBusiness')
  async suspendBusiness(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('businessId', Uuid) businessId: string,
    @Body(new ZodPipe(ReasonInput)) body: z.infer<typeof ReasonInput>,
  ) {
    return ok(await this.admin.suspendBusiness(actor, regionId, businessId, body.reason));
  }

  /** reinstateBusiness — region.businesses.suspend */
  @Post('businesses/:businessId/reinstate')
  @HttpCode(201)
  @Idempotent('reinstateBusiness')
  async reinstateBusiness(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('businessId', Uuid) businessId: string,
    @Body(new ZodPipe(ReasonInput)) body: z.infer<typeof ReasonInput>,
  ) {
    return ok(await this.admin.reinstateBusiness(actor, regionId, businessId, body.reason));
  }

  /** listAudit — region.audit.read */
  @Get('audit')
  async listAudit(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.admin.listAudit(actor, regionId, page);
    return list(items, nextCursor);
  }
}
