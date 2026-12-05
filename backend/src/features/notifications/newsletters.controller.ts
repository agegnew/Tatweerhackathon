import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe, zUuid } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { AUDIENCES, CHANNELS, ListQuery } from './model';
import { NewslettersService } from './newsletters.service';

/** OpenAPI #NewsletterInput. */
const NewsletterInput = z.strictObject({
  channel: z.enum(CHANNELS),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(10000),
  audience: z.enum(AUDIENCES),
  sendAt: z.iso.datetime({ offset: true }).optional(),
});
type NewsletterBody = z.infer<typeof NewsletterInput>;

/** Merchant newsletters: marketing.manage (draft/cancel/list) and marketing.send (send). */
@Controller('businesses/:businessId')
@RequireUser()
export class MerchantNewslettersController {
  constructor(private readonly newsletters: NewslettersService) {}

  @Post('newsletters')
  @HttpCode(201)
  @Idempotent('createMerchantNewsletter')
  async createMerchantNewsletter(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Body(new ZodPipe(NewsletterInput)) body: NewsletterBody,
  ) {
    return ok(await this.newsletters.createForBusiness(actor, businessId, body));
  }

  @Post('newsletters/:newsletterId/send')
  @HttpCode(202)
  @Idempotent('sendMerchantNewsletter')
  async sendMerchantNewsletter(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('newsletterId', new ZodPipe(zUuid)) newsletterId: string,
  ) {
    return ok(await this.newsletters.sendForBusiness(actor, businessId, newsletterId));
  }

  @Post('newsletters/:newsletterId/cancel')
  @HttpCode(201)
  @Idempotent('cancelMerchantNewsletter')
  async cancelMerchantNewsletter(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('newsletterId', new ZodPipe(zUuid)) newsletterId: string,
  ) {
    return ok(await this.newsletters.cancelForBusiness(actor, businessId, newsletterId));
  }

  @Get('management/newsletters')
  async listManagedNewsletters(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Query(new ZodPipe(ListQuery)) query: z.infer<typeof ListQuery>,
  ) {
    const page = await this.newsletters.listForBusiness(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }
}

/** Regional newsletters: region.marketing.manage (draft/cancel/list) and region.marketing.send (send). */
@Controller('admin/regions/:regionId/newsletters')
@RequireUser()
export class RegionalNewslettersController {
  constructor(private readonly newsletters: NewslettersService) {}

  @Post()
  @HttpCode(201)
  @Idempotent('createRegionalNewsletter')
  async createRegionalNewsletter(
    @CurrentActor() actor: Actor,
    @Param('regionId', new ZodPipe(zUuid)) regionId: string,
    @Body(new ZodPipe(NewsletterInput)) body: NewsletterBody,
  ) {
    return ok(await this.newsletters.createForRegion(actor, regionId, body));
  }

  @Post(':newsletterId/send')
  @HttpCode(202)
  @Idempotent('sendRegionalNewsletter')
  async sendRegionalNewsletter(
    @CurrentActor() actor: Actor,
    @Param('regionId', new ZodPipe(zUuid)) regionId: string,
    @Param('newsletterId', new ZodPipe(zUuid)) newsletterId: string,
  ) {
    return ok(await this.newsletters.sendForRegion(actor, regionId, newsletterId));
  }

  @Post(':newsletterId/cancel')
  @HttpCode(201)
  @Idempotent('cancelRegionalNewsletter')
  async cancelRegionalNewsletter(
    @CurrentActor() actor: Actor,
    @Param('regionId', new ZodPipe(zUuid)) regionId: string,
    @Param('newsletterId', new ZodPipe(zUuid)) newsletterId: string,
  ) {
    return ok(await this.newsletters.cancelForRegion(actor, regionId, newsletterId));
  }

  @Get()
  async listManagedRegionalNewsletters(
    @CurrentActor() actor: Actor,
    @Param('regionId', new ZodPipe(zUuid)) regionId: string,
    @Query(new ZodPipe(ListQuery)) query: z.infer<typeof ListQuery>,
  ) {
    const page = await this.newsletters.listForRegion(actor, regionId, query);
    return list(page.items, page.nextCursor);
  }
}
