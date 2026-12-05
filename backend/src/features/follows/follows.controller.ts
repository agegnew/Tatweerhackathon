import { Controller, Delete, Get, HttpCode, Param, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe, zQueryInt, zUuid } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { FollowsService } from './follows.service';

const ListQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: zQueryInt(1, 100).default(20),
});

/** /me/follows — own follow relationships (permission: self). A follow is not marketing consent. */
@Controller('me/follows')
@RequireUser()
export class FollowsController {
  constructor(private readonly follows: FollowsService) {}

  @Get()
  async listFollows(@CurrentActor() actor: Actor, @Query(new ZodPipe(ListQuery)) query: z.infer<typeof ListQuery>) {
    const page = await this.follows.list(actor.user!.id, query);
    return list(page.items, page.nextCursor);
  }

  @Put(':businessId')
  @HttpCode(200)
  async followBusiness(@CurrentActor() actor: Actor, @Param('businessId', new ZodPipe(zUuid)) businessId: string) {
    await this.follows.follow(actor.user!.id, businessId);
    return ok({ accepted: true as const });
  }

  @Delete(':businessId')
  @HttpCode(200)
  async unfollowBusiness(@CurrentActor() actor: Actor, @Param('businessId', new ZodPipe(zUuid)) businessId: string) {
    await this.follows.unfollow(actor.user!.id, businessId);
    return ok({ accepted: true as const });
  }
}
