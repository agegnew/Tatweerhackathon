import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { z } from 'zod';
import { list, ok, PageQuery } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { MembershipsService } from './memberships.service';

const MembershipPatch = z.strictObject({
  permissions: z.array(z.string().max(100)).max(100).optional(),
  branchIds: z.array(z.uuid()).max(100).optional(),
  allBranches: z.boolean().optional(),
  status: z.enum(['ACTIVE', 'REVOKED']).optional(),
  role: z.enum(['MANAGER', 'STAFF']).optional(),
});

@Controller('businesses/:businessId/memberships')
@RequireUser()
export class MembershipsController {
  constructor(private readonly memberships: MembershipsService) {}

  /** listBusinessMemberships — memberships.read */
  @Get()
  async listBusinessMemberships(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(z.uuid())) businessId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.memberships.list(actor, businessId, page);
    return list(items, nextCursor);
  }

  /** updateMembership — memberships.manage; no self-escalation, owner protected, audited. */
  @Patch(':membershipId')
  async updateMembership(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(z.uuid())) businessId: string,
    @Param('membershipId', new ZodPipe(z.uuid())) membershipId: string,
    @Body(new ZodPipe(MembershipPatch)) body: z.infer<typeof MembershipPatch>,
  ) {
    return ok(await this.memberships.update(actor, businessId, membershipId, body));
  }
}
