import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { zUuid, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { LoyaltyPageQuery } from './paging';
import { ConfirmRedemptionSchema, RedemptionInputSchema, RewardInputSchema } from './reward-model';
import { RewardsService } from './rewards.service';

type PageQ = z.infer<typeof LoyaltyPageQuery>;

/** BE-018 endpoints. Thin: validation here, authorization/state rules in RewardsService. */
@Controller()
export class RewardsController {
  constructor(private readonly rewards: RewardsService) {}

  /** listMyRewards — the caller's own grants (private; default Cache-Control: no-store). */
  @Get('me/rewards')
  @RequireUser()
  async listMyRewards(@CurrentActor() actor: Actor, @Query(new ZodPipe(LoyaltyPageQuery)) q: PageQ) {
    const { items, nextCursor } = await this.rewards.listMine(actor.user!.id, q);
    return list(items, nextCursor);
  }

  /** createMerchantReward — `rewards.manage`; created as DRAFT. */
  @Post('businesses/:businessId/rewards')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createMerchantReward')
  async createMerchantReward(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Body(new ZodPipe(RewardInputSchema)) body: z.infer<typeof RewardInputSchema>,
  ) {
    return ok(await this.rewards.createDefinition(actor, businessId, body));
  }

  /** updateMerchantRewardDraft — `rewards.manage`; DRAFT only. */
  @Patch('businesses/:businessId/rewards/:rewardDefinitionId')
  @RequireUser()
  async updateMerchantRewardDraft(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('rewardDefinitionId', new ZodPipe(zUuid)) rewardDefinitionId: string,
    @Body(new ZodPipe(RewardInputSchema)) body: z.infer<typeof RewardInputSchema>,
  ) {
    return ok(await this.rewards.updateDraft(actor, businessId, rewardDefinitionId, body));
  }

  /** activateMerchantReward — `rewards.manage`; funded capacity required. */
  @Post('businesses/:businessId/rewards/:rewardDefinitionId/activate')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('activateMerchantReward')
  async activateMerchantReward(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('rewardDefinitionId', new ZodPipe(zUuid)) rewardDefinitionId: string,
  ) {
    return ok(await this.rewards.activate(actor, businessId, rewardDefinitionId));
  }

  /** pauseMerchantReward — `rewards.manage`; stops new grants, honors existing ones. */
  @Post('businesses/:businessId/rewards/:rewardDefinitionId/pause')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('pauseMerchantReward')
  async pauseMerchantReward(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('rewardDefinitionId', new ZodPipe(zUuid)) rewardDefinitionId: string,
  ) {
    return ok(await this.rewards.pause(actor, businessId, rewardDefinitionId));
  }

  /** listManagedRewards — `rewards.read`; drafts, active, paused and ended definitions. */
  @Get('businesses/:businessId/management/rewards')
  @RequireUser()
  async listManagedRewards(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Query(new ZodPipe(LoyaltyPageQuery)) q: PageQ,
  ) {
    const { items, nextCursor } = await this.rewards.listManaged(actor, businessId, q);
    return list(items, nextCursor);
  }

  /** reserveReward — reward owner; returns the short-lived redemption proof (stored encrypted on replay). */
  @Post('rewards/:rewardGrantId/reserve')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('reserveReward', { sensitive: true })
  async reserveReward(
    @CurrentActor() actor: Actor,
    @Param('rewardGrantId', new ZodPipe(zUuid)) rewardGrantId: string,
    @Body(new ZodPipe(RedemptionInputSchema)) body: z.infer<typeof RedemptionInputSchema>,
  ) {
    return ok(await this.rewards.reserve(actor, rewardGrantId, body));
  }

  /** cancelRedemption — reward owner releases an unconfirmed reservation. */
  @Post('reward-redemptions/:redemptionId/cancel')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('cancelRedemption')
  async cancelRedemption(@CurrentActor() actor: Actor, @Param('redemptionId', new ZodPipe(zUuid)) redemptionId: string) {
    return ok(await this.rewards.cancel(actor, redemptionId));
  }

  /** getMyRedemption — the reward owner (B8): status and reward summary; the proof is never returned again. */
  @Get('reward-redemptions/:redemptionId')
  @RequireUser()
  async getMyRedemption(@CurrentActor() actor: Actor, @Param('redemptionId', new ZodPipe(zUuid)) redemptionId: string) {
    return ok(await this.rewards.getMine(actor, redemptionId));
  }

  /** getBusinessRedemption — `rewards.redeem` of the redeeming business (B8): what a scanned reward code is for. */
  @Get('businesses/:businessId/reward-redemptions/:redemptionId')
  @RequireUser()
  async getBusinessRedemption(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('redemptionId', new ZodPipe(zUuid)) redemptionId: string,
  ) {
    return ok(await this.rewards.getForBusiness(actor, businessId, redemptionId));
  }

  /** confirmRedemption — `rewards.redeem` of the redeeming business; single-use. */
  @Post('businesses/:businessId/reward-redemptions/:redemptionId/confirm')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('confirmRedemption')
  async confirmRedemption(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('redemptionId', new ZodPipe(zUuid)) redemptionId: string,
    @Body(new ZodPipe(ConfirmRedemptionSchema)) body: z.infer<typeof ConfirmRedemptionSchema>,
  ) {
    return ok(await this.rewards.confirm(actor, businessId, redemptionId, body.redemptionToken));
  }
}
