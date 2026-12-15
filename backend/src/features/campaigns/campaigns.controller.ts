import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { requireIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { DEFAULT_PAGE_SIZE, list, MAX_PAGE_SIZE, ok } from '../../core/http/pagination';
import { zQueryInt, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { CampaignInput, CampaignInputSchema, zMinor, zText } from './campaign-terms';
import { CampaignsService } from './campaigns.service';
import { ParticipationInput, ParticipationInputSchema, ParticipationsService } from './participations.service';

const Uuid = new ZodPipe(z.uuid());
const PageQuery = z.strictObject({
  cursor: z.string().min(1).max(200).optional(),
  limit: zQueryInt(1, MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});
type PageQueryDto = z.infer<typeof PageQuery>;
const PublicListQuery = PageQuery.extend({ regionId: z.uuid().optional() });
/** publishCampaign has no request body; anything sent is rejected rather than silently ignored. */
const EmptyBody = z.strictObject({});
const InvitationInput = z.strictObject({ businessIds: z.array(z.uuid()).min(1).max(100) });
const FundingInput = z.strictObject({
  funderName: zText(1, 200),
  commitmentReference: zText(1, 200),
  committedMinor: zMinor.min(1),
  isSimulated: z.boolean(),
});
const OperatorInput = z.strictObject({
  userId: z.uuid(),
  permissions: z.array(z.enum(['fulfillment.read', 'fulfillment.operate'])).min(1).max(2),
});
const PauseInput = z.strictObject({ reason: zText(1, 2000) });
const DecisionInput = z.strictObject({ reason: zText(1, 1000) });

/** Community campaign administration (BE-029): region-scoped, every write audited. Economics validation is BE-030. */
@Controller('admin/regions/:regionId/campaigns')
@RequireUser()
export class CampaignsAdminController {
  constructor(private readonly campaigns: CampaignsService) {}

  /** createCampaign — region.campaigns.manage; idempotent; always a DRAFT (ETag = version). */
  @Post()
  @HttpCode(201)
  @Idempotent('createCampaign')
  async createCampaign(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Body(new ZodPipe(CampaignInputSchema)) body: CampaignInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const campaign = await this.campaigns.create(actor, regionId, body);
    setEtag(res, campaign.version);
    return ok(campaign);
  }

  /** listManagedCampaigns — region.campaigns.manage; drafts included. */
  @Get()
  async listManagedCampaigns(@CurrentActor() actor: Actor, @Param('regionId', Uuid) regionId: string, @Query(new ZodPipe(PageQuery)) query: PageQueryDto) {
    const page = await this.campaigns.listManaged(actor, regionId, query);
    return list(page.items, page.nextCursor);
  }

  /** getManagedCampaign — region.campaigns.manage; latest terms incl. cost policy. */
  @Get(':campaignId')
  async getManagedCampaign(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const campaign = await this.campaigns.getManaged(actor, regionId, campaignId);
    setEtag(res, campaign.version);
    return ok(campaign);
  }

  /** updateCampaign — region.campaigns.manage; If-Match required; material edits of offered terms create a new version. */
  @Patch(':campaignId')
  async updateCampaign(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(CampaignInputSchema)) body: CampaignInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const campaign = await this.campaigns.update(actor, regionId, campaignId, requireIfMatch(ifMatch), body);
    setEtag(res, campaign.version);
    return ok(campaign);
  }

  /** inviteCampaignBusinesses — region.campaigns.manage; idempotent; invites to the exact latest version. */
  @Post(':campaignId/invitations')
  @HttpCode(201)
  @Idempotent('inviteCampaignBusinesses')
  async inviteCampaignBusinesses(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Body(new ZodPipe(InvitationInput)) body: z.infer<typeof InvitationInput>,
  ) {
    return list(await this.campaigns.invite(actor, regionId, campaignId, body.businessIds), null);
  }

  /** commitCampaignFunding — region.campaigns.finance; idempotent; simulated sponsor commitment. */
  @Post(':campaignId/funding')
  @HttpCode(201)
  @Idempotent('commitCampaignFunding')
  async commitCampaignFunding(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Body(new ZodPipe(FundingInput)) body: z.infer<typeof FundingInput>,
  ) {
    return ok(await this.campaigns.commitFunding(actor, regionId, campaignId, body));
  }

  /** assignCampaignOperator — region.fulfillment.manage; idempotent. */
  @Post(':campaignId/operators')
  @HttpCode(201)
  @Idempotent('assignCampaignOperator')
  async assignCampaignOperator(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Body(new ZodPipe(OperatorInput)) body: z.infer<typeof OperatorInput>,
  ) {
    return ok(await this.campaigns.assignOperator(actor, regionId, campaignId, body));
  }

  /** getCampaignReadiness — region.campaigns.manage; the live publication checklist (read-only, never cached). */
  @Get(':campaignId/readiness')
  async getCampaignReadiness(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return ok(await this.campaigns.readiness(actor, regionId, campaignId));
  }

  /** listCampaignParticipations — region.campaigns.manage. */
  @Get(':campaignId/participations')
  async listCampaignParticipations(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Query(new ZodPipe(PageQuery)) query: PageQueryDto,
  ) {
    const page = await this.campaigns.listParticipations(actor, regionId, campaignId, query);
    return list(page.items, page.nextCursor);
  }

  /** publishCampaign — region.campaigns.manage; idempotent; If-Match = the latest version being published. */
  @Post(':campaignId/publish')
  @HttpCode(201)
  @Idempotent('publishCampaign')
  async publishCampaign(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(EmptyBody)) _body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const campaign = await this.campaigns.publish(actor, regionId, campaignId, requireIfMatch(ifMatch));
    setEtag(res, campaign.version);
    return ok(campaign);
  }

  /** pauseCampaign — region.campaigns.manage; idempotent. */
  @Post(':campaignId/pause')
  @HttpCode(201)
  @Idempotent('pauseCampaign')
  async pauseCampaign(
    @CurrentActor() actor: Actor,
    @Param('regionId', Uuid) regionId: string,
    @Param('campaignId', Uuid) campaignId: string,
    @Body(new ZodPipe(PauseInput)) body: z.infer<typeof PauseInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const campaign = await this.campaigns.pause(actor, regionId, campaignId, body.reason);
    setEtag(res, campaign.version);
    return ok(campaign);
  }
}

/** Merchant campaign invitations and commitments (BE-029): own business only. */
@Controller('businesses/:businessId/campaign-participations')
@RequireUser()
export class ParticipationsController {
  constructor(private readonly participations: ParticipationsService) {}

  /** listParticipations — campaigns.read. */
  @Get()
  async listParticipations(@CurrentActor() actor: Actor, @Param('businessId', Uuid) businessId: string, @Query(new ZodPipe(PageQuery)) query: PageQueryDto) {
    const page = await this.participations.list(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** getParticipationTerms — campaigns.read; readable while the campaign is unpublished. */
  @Get(':participationId')
  async getParticipationTerms(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Param('participationId', Uuid) participationId: string,
  ) {
    return ok(await this.participations.terms(actor, businessId, participationId));
  }

  /** acceptCampaign — campaigns.accept_terms; idempotent; exact version + terms hash + own products/payouts. */
  @Post(':participationId/accept')
  @HttpCode(201)
  @Idempotent('acceptCampaign')
  async acceptCampaign(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Param('participationId', Uuid) participationId: string,
    @Body(new ZodPipe(ParticipationInputSchema)) body: ParticipationInput,
  ) {
    return ok(await this.participations.accept(actor, businessId, participationId, body));
  }

  /** declineCampaign — campaigns.accept_terms; idempotent; no financial commitment. */
  @Post(':participationId/decline')
  @HttpCode(201)
  @Idempotent('declineCampaign')
  async declineCampaign(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Param('participationId', Uuid) participationId: string,
    @Body(new ZodPipe(DecisionInput)) body: z.infer<typeof DecisionInput>,
  ) {
    return ok(await this.participations.decline(actor, businessId, participationId, body.reason));
  }

  /** withdrawCampaign — campaigns.accept_terms; idempotent; obligations preserved. */
  @Post(':participationId/withdraw')
  @HttpCode(201)
  @Idempotent('withdrawCampaign')
  async withdrawCampaign(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Param('participationId', Uuid) participationId: string,
    @Body(new ZodPipe(DecisionInput)) body: z.infer<typeof DecisionInput>,
  ) {
    return ok(await this.participations.withdraw(actor, businessId, participationId, body.reason));
  }
}

/** Public campaign discovery (BE-029): published campaigns only; no payouts, funding or cost policy. */
@Controller('campaigns')
export class PublicCampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  /** listCampaigns — public; briefly shared-cacheable. */
  @Get()
  async listCampaigns(@Query(new ZodPipe(PublicListQuery)) query: z.infer<typeof PublicListQuery>, @Res({ passthrough: true }) res: Response) {
    const page = await this.campaigns.listPublic(query);
    res.setHeader('Cache-Control', 'public, max-age=60');
    return list(page.items, page.nextCursor);
  }

  /** getCampaign — public; exact eligible products and terms of the served version. */
  @Get(':campaignId')
  async getCampaign(@Param('campaignId', Uuid) campaignId: string, @Res({ passthrough: true }) res: Response) {
    const campaign = await this.campaigns.getPublic(campaignId);
    res.setHeader('Cache-Control', 'public, max-age=60');
    return ok(campaign);
  }
}
