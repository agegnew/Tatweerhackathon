import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { requireIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok, PageQuery } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { BusinessesService } from './businesses.service';
import { BusinessCreate, BusinessPatch, VerificationInput } from './schemas';

const BusinessId = new ZodPipe(z.uuid());

/**
 * Business onboarding endpoints. `GET /businesses` (discovery list) is owned by the discovery feature;
 * this controller only declares the other routes on the same path.
 */
@Controller('businesses')
export class BusinessesController {
  constructor(private readonly businesses: BusinessesService) {}

  /** createBusiness — verified user; creates an own DRAFT with an OWNER membership. */
  @Post()
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createBusiness')
  async createBusiness(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodPipe(BusinessCreate)) body: z.infer<typeof BusinessCreate>,
  ) {
    const business = await this.businesses.create(actor, body);
    setEtag(res, business.version);
    return ok(business);
  }

  /** getBusiness — public approved storefront (VERIFIED only, public projection). */
  @Get(':businessId')
  @Header('Cache-Control', 'public, max-age=60')
  async getBusiness(@Param('businessId', BusinessId) businessId: string) {
    return ok(await this.businesses.getPublic(businessId));
  }

  /** getManagedBusiness — business.read; any status. */
  @Get(':businessId/management')
  @RequireUser()
  async getManagedBusiness(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Param('businessId', BusinessId) businessId: string,
  ) {
    const business = await this.businesses.getManaged(actor, businessId);
    setEtag(res, business.version);
    return ok(business);
  }

  /** updateBusiness — business.profile.write with If-Match; status/verification cannot be set here. */
  @Patch(':businessId')
  @RequireUser()
  async updateBusiness(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Param('businessId', BusinessId) businessId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(BusinessPatch)) body: z.infer<typeof BusinessPatch>,
  ) {
    const expected = requireIfMatch(ifMatch);
    const business = await this.businesses.update(actor, businessId, expected, body);
    setEtag(res, business.version);
    return ok(business);
  }

  /** submitBusinessVerification — business.verification.submit; DRAFT/REJECTED → PENDING_REVIEW. */
  @Post(':businessId/submit-verification')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('submitBusinessVerification')
  async submitBusinessVerification(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Param('businessId', BusinessId) businessId: string,
    @Body(new ZodPipe(VerificationInput)) body: z.infer<typeof VerificationInput>,
  ) {
    const business = await this.businesses.submitVerification(actor, businessId, body);
    setEtag(res, business.version);
    return ok(business);
  }

  /** listOwnVerificationHistory — business.verification.read; newest first. */
  @Get(':businessId/verifications')
  @RequireUser()
  async listOwnVerificationHistory(
    @CurrentActor() actor: Actor,
    @Param('businessId', BusinessId) businessId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.businesses.listOwnVerifications(actor, businessId, page);
    return list(items, nextCursor);
  }
}
