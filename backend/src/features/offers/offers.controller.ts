import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { requireIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { DEFAULT_PAGE_SIZE, list, MAX_PAGE_SIZE, ok } from '../../core/http/pagination';
import { zQueryInt, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { OfferInput, OfferInputSchema } from './offer-terms';
import { OffersService } from './offers.service';

const PageQuery = z.strictObject({
  cursor: z.string().min(1).max(200).optional(),
  limit: zQueryInt(1, MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});
type PageQueryDto = z.infer<typeof PageQuery>;
/** publishOffer / pauseOffer have no request body; anything sent is rejected rather than silently ignored. */
const EmptyBody = z.strictObject({});

/** Merchant offers (BE-022): public active list, managed list and the draft → publish → pause lifecycle. */
@Controller('businesses/:businessId')
export class OffersController {
  constructor(private readonly offers: OffersService) {}

  /** listBusinessOffers — public: published offers running now of a verified business (briefly shared-cacheable). */
  @Get('offers')
  async listBusinessOffers(
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(PageQuery)) query: PageQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const page = await this.offers.listPublic(businessId, query);
    res.setHeader('Cache-Control', 'public, max-age=60');
    return list(page.items, page.nextCursor);
  }

  /** listManagedOffers — offers.read: drafts, paused and ended offers included. */
  @Get('management/offers')
  @RequireUser()
  async listManagedOffers(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Query(new ZodPipe(PageQuery)) query: PageQueryDto) {
    const page = await this.offers.listManaged(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** createOffer — offers.manage; idempotent; always a DRAFT. */
  @Post('offers')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createOffer')
  async createOffer(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(OfferInputSchema)) body: OfferInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const offer = await this.offers.create(actor, businessId, body);
    setEtag(res, offer.version);
    return ok(offer);
  }

  /** updateOffer — offers.manage, If-Match required; economic edits of published terms create a new version. */
  @Patch('offers/:offerId')
  @RequireUser()
  async updateOffer(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('offerId') offerId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(OfferInputSchema)) body: OfferInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const offer = await this.offers.update(actor, businessId, offerId, requireIfMatch(ifMatch), body);
    setEtag(res, offer.version);
    return ok(offer);
  }

  /** publishOffer — offers.manage; idempotent; validated, unexpired terms of a verified business. */
  @Post('offers/:offerId/publish')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('publishOffer')
  async publishOffer(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('offerId') offerId: string,
    @Body(new ZodPipe(EmptyBody)) _body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const offer = await this.offers.publish(actor, businessId, offerId);
    setEtag(res, offer.version);
    return ok(offer);
  }

  /** pauseOffer — offers.manage; idempotent; stops new use, preserves accepted purchases. */
  @Post('offers/:offerId/pause')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('pauseOffer')
  async pauseOffer(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('offerId') offerId: string,
    @Body(new ZodPipe(EmptyBody)) _body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const offer = await this.offers.pause(actor, businessId, offerId);
    setEtag(res, offer.version);
    return ok(offer);
  }
}
