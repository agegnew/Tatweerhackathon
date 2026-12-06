import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { parseIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { PageQuery, PageQueryDto } from '../live-liwa/content.schemas';
import { EventInput, EventInputDto, ListEventsQuery, ListEventsQueryDto } from './events.schemas';
import { EventsService } from './events.service';

/** Public Return to Liwa events. */
@Controller('events')
export class PublicEventsController {
  constructor(private readonly events: EventsService) {}

  /** listEvents — public: current/upcoming published events of verified organizers in active regions. */
  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  async listEvents(@Query(new ZodPipe(ListEventsQuery)) query: ListEventsQueryDto) {
    const page = await this.events.listPublic(query);
    return list(page.items, page.nextCursor);
  }

  /** getEvent — public; cancelled/over events that were public stay readable with an accurate status. */
  @Get(':eventId')
  @Header('Cache-Control', 'public, max-age=60')
  async getEvent(@Param('eventId') eventId: string) {
    return ok(await this.events.getPublic(eventId));
  }
}

/** Merchant-owned events. */
@Controller('businesses/:businessId')
export class BusinessEventsController {
  constructor(private readonly events: EventsService) {}

  /** listManagedEvents — events.read. */
  @Get('management/events')
  @RequireUser()
  async listManagedEvents(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(PageQuery)) query: PageQueryDto,
  ) {
    const page = await this.events.listMerchant(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** createMerchantEvent — events.write; idempotent. */
  @Post('events')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createMerchantEvent')
  async createMerchantEvent(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(EventInput)) body: EventInputDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const event = await this.events.createMerchant(actor, businessId, body);
    setEtag(res, event.version);
    return ok(event.data);
  }

  /** updateMerchantEvent — events.write; If-Match optional (not declared by the contract), 412 when stale. */
  @Patch('events/:eventId')
  @RequireUser()
  async updateMerchantEvent(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('eventId') eventId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(EventInput)) body: EventInputDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const event = await this.events.updateMerchant(actor, businessId, eventId, parseIfMatch(ifMatch), body);
    setEtag(res, event.version);
    return ok(event.data);
  }
}

/** Regional community events (region.events.manage). */
@Controller('admin/regions/:regionId')
export class RegionalEventsController {
  constructor(private readonly events: EventsService) {}

  /** listManagedRegionalEvents. */
  @Get('events')
  @RequireUser()
  async listManagedRegionalEvents(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Query(new ZodPipe(PageQuery)) query: PageQueryDto,
  ) {
    const page = await this.events.listRegional(actor, regionId, query);
    return list(page.items, page.nextCursor);
  }

  /** createRegionalEvent — idempotent; audited. */
  @Post('events')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createRegionalEvent')
  async createRegionalEvent(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Body(new ZodPipe(EventInput)) body: EventInputDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const event = await this.events.createRegional(actor, regionId, body);
    setEtag(res, event.version);
    return ok(event.data);
  }

  /** updateRegionalEvent — audited; If-Match optional, 412 when stale. */
  @Patch('events/:eventId')
  @RequireUser()
  async updateRegionalEvent(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Param('eventId') eventId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(EventInput)) body: EventInputDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const event = await this.events.updateRegional(actor, regionId, eventId, parseIfMatch(ifMatch), body);
    setEtag(res, event.version);
    return ok(event.data);
  }
}
