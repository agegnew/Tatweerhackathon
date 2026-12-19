import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { AwardsService } from './awards.service';
import {
  AcceptInput,
  AcceptInputDto,
  AwardInput,
  AwardInputDto,
  AwardsQuery,
  AwardsQueryDto,
  BookingInput,
  BookingInputDto,
  BookingsQuery,
  BookingsQueryDto,
  CareInput,
  CareInputDto,
  DeclineInput,
  DeclineInputDto,
  OfferInput,
  OfferInputDto,
  OfferPatch,
  OfferPatchDto,
  ProgressInput,
  ProgressInputDto,
  PublicOffersQuery,
  PublicOffersQueryDto,
  ReadyInput,
  ReadyInputDto,
} from './seasons.schemas';
import { SeasonsService } from './seasons.service';

/** Public: what can be booked ahead, and the verified champions. */
@Controller()
export class PublicSeasonsController {
  constructor(
    private readonly seasons: SeasonsService,
    private readonly awards: AwardsService,
  ) {}

  @Get('season-offers')
  @Header('Cache-Control', 'public, max-age=30')
  async listSeasonOffers(@Query(new ZodPipe(PublicOffersQuery)) q: PublicOffersQueryDto) {
    return list(await this.seasons.listPublic(q));
  }

  @Get('season-offers/:offerId')
  @Header('Cache-Control', 'public, max-age=30')
  async getSeasonOffer(@Param('offerId') offerId: string) {
    return ok(await this.seasons.getPublic(offerId));
  }

  @Get('businesses/:businessId/season-offers')
  @Header('Cache-Control', 'public, max-age=30')
  async listBusinessSeasonOffers(@Param('businessId') businessId: string) {
    return list(await this.seasons.listForBusiness(businessId));
  }

  @Get('awards')
  @Header('Cache-Control', 'public, max-age=60')
  async listAwards(@Query(new ZodPipe(AwardsQuery)) q: AwardsQueryDto) {
    return list(await this.awards.listPublic(q));
  }

  @Get('businesses/:businessId/awards')
  @Header('Cache-Control', 'public, max-age=60')
  async listBusinessAwards(@Param('businessId') businessId: string) {
    return list(await this.awards.listForBusiness(businessId));
  }
}

/** The visitor's own bookings. */
@Controller()
@RequireUser()
export class MySeasonBookingsController {
  constructor(private readonly seasons: SeasonsService) {}

  @Post('season-offers/:offerId/bookings')
  @HttpCode(201)
  async bookSeasonOffer(@CurrentActor() actor: Actor, @Param('offerId') offerId: string, @Body(new ZodPipe(BookingInput)) body: BookingInputDto) {
    return ok(await this.seasons.book(actor, offerId, body));
  }

  @Get('me/season-bookings')
  async listMySeasonBookings(@CurrentActor() actor: Actor) {
    return list(await this.seasons.listMine(actor));
  }

  @Get('me/season-bookings/:bookingId')
  async getMySeasonBooking(@CurrentActor() actor: Actor, @Param('bookingId') bookingId: string) {
    return ok(await this.seasons.getMine(actor, bookingId));
  }

  @Post('me/season-bookings/:bookingId/cancel')
  @HttpCode(200)
  async cancelMySeasonBooking(@CurrentActor() actor: Actor, @Param('bookingId') bookingId: string) {
    return ok(await this.seasons.cancelMine(actor, bookingId));
  }

  @Put('me/season-bookings/:bookingId/care')
  @HttpCode(200)
  async setSeasonCare(@CurrentActor() actor: Actor, @Param('bookingId') bookingId: string, @Body(new ZodPipe(CareInput)) body: CareInputDto) {
    return ok(await this.seasons.setCare(actor, bookingId, body));
  }
}

/** A farm or maker's offers and bookings. */
@Controller('businesses/:businessId')
@RequireUser()
export class BusinessSeasonsController {
  constructor(private readonly seasons: SeasonsService) {}

  @Get('management/season-offers')
  async listManagedSeasonOffers(@CurrentActor() actor: Actor, @Param('businessId') businessId: string) {
    return list(await this.seasons.listManaged(actor, businessId));
  }

  @Post('season-offers')
  @HttpCode(201)
  async createSeasonOffer(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Body(new ZodPipe(OfferInput)) body: OfferInputDto) {
    return ok(await this.seasons.createOffer(actor, businessId, body));
  }

  @Patch('season-offers/:offerId')
  async updateSeasonOffer(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('offerId') offerId: string,
    @Body(new ZodPipe(OfferPatch)) body: OfferPatchDto,
  ) {
    return ok(await this.seasons.updateOffer(actor, businessId, offerId, body));
  }

  @Post('season-offers/:offerId/ready')
  @HttpCode(200)
  async markSeasonOfferReady(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('offerId') offerId: string,
    @Body(new ZodPipe(ReadyInput)) body: ReadyInputDto,
  ) {
    return ok(await this.seasons.markOfferReady(actor, businessId, offerId, body));
  }

  @Post('season-offers/:offerId/deliver-all')
  @HttpCode(200)
  async deliverAllSeasonBookings(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Param('offerId') offerId: string) {
    return ok(await this.seasons.deliverAll(actor, businessId, offerId));
  }

  @Get('management/season-bookings')
  async listManagedSeasonBookings(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Query(new ZodPipe(BookingsQuery)) q: BookingsQueryDto) {
    return list(await this.seasons.listManagedBookings(actor, businessId, q));
  }

  @Get('management/season-bookings/:bookingId')
  async getManagedSeasonBooking(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Param('bookingId') bookingId: string) {
    return ok(await this.seasons.getManagedBooking(actor, businessId, bookingId));
  }

  @Post('season-bookings/:bookingId/accept')
  @HttpCode(200)
  async acceptSeasonBooking(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('bookingId') bookingId: string,
    @Body(new ZodPipe(AcceptInput)) body: AcceptInputDto,
  ) {
    return ok(await this.seasons.accept(actor, businessId, bookingId, body));
  }

  @Post('season-bookings/:bookingId/decline')
  @HttpCode(200)
  async declineSeasonBooking(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('bookingId') bookingId: string,
    @Body(new ZodPipe(DeclineInput)) body: DeclineInputDto,
  ) {
    return ok(await this.seasons.decline(actor, businessId, bookingId, body));
  }

  @Post('season-bookings/:bookingId/progress')
  @HttpCode(200)
  async seasonBookingProgress(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('bookingId') bookingId: string,
    @Body(new ZodPipe(ProgressInput)) body: ProgressInputDto,
  ) {
    return ok(await this.seasons.progress(actor, businessId, bookingId, body));
  }

  @Post('season-bookings/:bookingId/ready')
  @HttpCode(200)
  async markSeasonBookingReady(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Param('bookingId') bookingId: string) {
    return ok(await this.seasons.markBookingReady(actor, businessId, bookingId));
  }

  @Post('season-bookings/:bookingId/deliver')
  @HttpCode(200)
  async deliverSeasonBooking(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Param('bookingId') bookingId: string) {
    return ok(await this.seasons.deliver(actor, businessId, bookingId));
  }
}

/** Official competition results (community admin). */
@Controller('admin/regions/:regionId/awards')
@RequireUser()
export class RegionAwardsController {
  constructor(private readonly awards: AwardsService) {}

  @Get()
  async listRegionAwards(@CurrentActor() actor: Actor, @Param('regionId') regionId: string) {
    return list(await this.awards.listRegion(actor, regionId));
  }

  @Post()
  @HttpCode(201)
  async createRegionAward(@CurrentActor() actor: Actor, @Param('regionId') regionId: string, @Body(new ZodPipe(AwardInput)) body: AwardInputDto) {
    return ok(await this.awards.create(actor, regionId, body));
  }

  @Post(':awardId/revoke')
  @HttpCode(200)
  async revokeRegionAward(@CurrentActor() actor: Actor, @Param('regionId') regionId: string, @Param('awardId') awardId: string) {
    return ok(await this.awards.revoke(actor, regionId, awardId));
  }
}
