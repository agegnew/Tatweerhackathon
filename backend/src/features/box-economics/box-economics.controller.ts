import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireActor, RequireUser } from '../../core/security/decorators';
import { BoxQuoteInput, BoxQuoteInputSchema, EmptyBodySchema } from './box-economics.schemas';
import { BoxQuotesService } from './box-quotes.service';
import { CampaignValidationService } from './campaign-validation.service';

/** Liwa Box economics (BE-030): the customer quote and the administrator's worst-case funding proof. Both answer 200. */
@Controller()
export class BoxEconomicsController {
  constructor(
    private readonly quotes: BoxQuotesService,
    private readonly validation: CampaignValidationService,
  ) {}

  /** quoteBox — customer or bound guest; validates the selection and returns the exact box price (a stored quote). */
  @Post('campaigns/:campaignId/quote')
  @HttpCode(200)
  @RequireActor()
  async quoteBox(@CurrentActor() actor: Actor, @Param('campaignId') campaignId: string, @Body(new ZodPipe(BoxQuoteInputSchema)) body: BoxQuoteInput) {
    return ok(await this.quotes.quote(actor, campaignId, body));
  }

  /** validateCampaignEconomics — region.campaigns.manage; proves and records the worst permitted cost of the latest version. */
  @Post('admin/regions/:regionId/campaigns/:campaignId/validate')
  @HttpCode(200)
  @RequireUser()
  async validateCampaignEconomics(
    @CurrentActor() actor: Actor,
    @Param('regionId', new ZodPipe(z.uuid())) regionId: string,
    @Param('campaignId', new ZodPipe(z.uuid())) campaignId: string,
    @Body(new ZodPipe(EmptyBodySchema)) _body: unknown,
  ) {
    return ok(await this.validation.validate(actor, regionId, campaignId));
  }
}
