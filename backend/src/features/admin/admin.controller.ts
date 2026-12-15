import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, MAX_PAGE_SIZE, ok, PageQuery } from '../../core/http/pagination';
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
const BusinessListQuery = z.strictObject({
  status: z.enum(['DRAFT', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED', 'SUSPENDED', 'ARCHIVED']).optional(),
  verificationStatus: z.enum(['SUBMITTED', 'APPROVED', 'REJECTED', 'NEEDS_INFORMATION']).optional(),
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((v) => v || undefined),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
});

@Controller('admin/regions/:regionId')
@RequireUser()
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** listRegionBusinesses — region.businesses.verify or region.businesses.suspend; any status, newest first. */
  @Get('businesses')
  async listRegionBusinesses(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Query(new ZodPipe(BusinessListQuery)) query: z.infer<typeof BusinessListQuery>,
  ) {
    const { cursor, limit, ...filter } = query;
    const { items, nextCursor } = await this.admin.listBusinesses(actor, regionId, filter, { cursor, limit });
    return list(items, nextCursor);
  }

  /** getRegionBusiness — region.businesses.verify or region.businesses.suspend; read-only review projection. */
  @Get('businesses/:businessId')
  async getRegionBusiness(@CurrentActor() actor: Actor, @Param('regionId', Uuid) regionId: string, @Param('businessId', Uuid) businessId: string) {
    return ok(await this.admin.getBusiness(actor, regionId, businessId));
  }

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
