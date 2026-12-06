import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { zUuid, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { LoyaltyPageQuery } from '../rewards/paging';
import { ChallengeInputSchema } from './challenge-model';
import { ChallengesService } from './challenges.service';

const PublicListQuery = LoyaltyPageQuery.extend({ regionId: zUuid.optional() });
type PageQ = z.infer<typeof LoyaltyPageQuery>;
type Input = z.infer<typeof ChallengeInputSchema>;

/** BE-017 endpoints. Thin: validation here, scope/version rules in ChallengesService. */
@Controller()
export class ChallengesController {
  constructor(private readonly challenges: ChallengesService) {}

  /** listChallenges — public live challenge terms. */
  @Get('challenges')
  @Header('Cache-Control', 'public, max-age=60')
  async listChallenges(@Query(new ZodPipe(PublicListQuery)) q: z.infer<typeof PublicListQuery>) {
    const { items, nextCursor } = await this.challenges.listPublic(q.regionId, q);
    return list(items, nextCursor);
  }

  /** getChallenge — public versioned terms (any non-draft version). */
  @Get('challenges/:challengeId')
  @Header('Cache-Control', 'public, max-age=60')
  async getChallenge(@Param('challengeId', new ZodPipe(zUuid)) challengeId: string) {
    return ok(await this.challenges.getPublic(challengeId));
  }

  /** createRegionalChallenge — `region.challenges.manage`; DRAFT. */
  @Post('admin/regions/:regionId/challenges')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createRegionalChallenge')
  async createRegionalChallenge(
    @CurrentActor() actor: Actor,
    @Param('regionId', new ZodPipe(zUuid)) regionId: string,
    @Body(new ZodPipe(ChallengeInputSchema)) body: Input,
  ) {
    return ok(await this.challenges.createRegional(actor, regionId, body));
  }

  /** publishRegionalChallenge — `region.challenges.manage`; freezes the version. */
  @Post('admin/regions/:regionId/challenges/:challengeId/publish')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('publishRegionalChallenge')
  async publishRegionalChallenge(
    @CurrentActor() actor: Actor,
    @Param('regionId', new ZodPipe(zUuid)) regionId: string,
    @Param('challengeId', new ZodPipe(zUuid)) challengeId: string,
  ) {
    return ok(await this.challenges.publishRegional(actor, regionId, challengeId));
  }

  /** listMerchantChallenges — `rewards.read`; own versions in every state. */
  @Get('businesses/:businessId/challenges')
  @RequireUser()
  async listMerchantChallenges(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Query(new ZodPipe(LoyaltyPageQuery)) q: PageQ,
  ) {
    const { items, nextCursor } = await this.challenges.listMerchant(actor, businessId, q);
    return list(items, nextCursor);
  }

  /** createMerchantChallenge — `rewards.manage`; DRAFT counting the business's own stamps. */
  @Post('businesses/:businessId/challenges')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createMerchantChallenge')
  async createMerchantChallenge(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Body(new ZodPipe(ChallengeInputSchema)) body: Input,
  ) {
    return ok(await this.challenges.createMerchant(actor, businessId, body));
  }

  /** updateMerchantChallenge — `rewards.manage`; drafts in place, published terms → successor draft version. */
  @Patch('businesses/:businessId/challenges/:challengeId')
  @RequireUser()
  async updateMerchantChallenge(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('challengeId', new ZodPipe(zUuid)) challengeId: string,
    @Body(new ZodPipe(ChallengeInputSchema)) body: Input,
  ) {
    return ok(await this.challenges.updateMerchant(actor, businessId, challengeId, body));
  }

  /** publishMerchantChallenge — `rewards.manage`; requires an active funded reward. */
  @Post('businesses/:businessId/challenges/:challengeId/publish')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('publishMerchantChallenge')
  async publishMerchantChallenge(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('challengeId', new ZodPipe(zUuid)) challengeId: string,
  ) {
    return ok(await this.challenges.publishMerchant(actor, businessId, challengeId));
  }
}
