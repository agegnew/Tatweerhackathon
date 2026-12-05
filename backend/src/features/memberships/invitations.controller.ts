import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok, PageQuery } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { InvitationsService } from './invitations.service';

const InvitationInput = z.strictObject({
  identifier: z.string().trim().min(3).max(320),
  role: z.enum(['MANAGER', 'STAFF']),
  permissions: z.array(z.string().max(100)).max(100),
  branchIds: z.array(z.uuid()).max(100),
  allBranches: z.boolean(),
});

const BusinessId = new ZodPipe(z.uuid());

@Controller()
@RequireUser()
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  /** inviteEmployee — memberships.invite; token is delivered to the invitee, never returned. */
  @Post('businesses/:businessId/invitations')
  @HttpCode(201)
  @Idempotent('inviteEmployee')
  async inviteEmployee(
    @CurrentActor() actor: Actor,
    @Param('businessId', BusinessId) businessId: string,
    @Body(new ZodPipe(InvitationInput)) body: z.infer<typeof InvitationInput>,
  ) {
    return ok(await this.invitations.invite(actor, businessId, body));
  }

  /** listInvitations — memberships.read; pending (unaccepted, unrevoked) invitations, newest first. */
  @Get('businesses/:businessId/invitations')
  async listInvitations(
    @CurrentActor() actor: Actor,
    @Param('businessId', BusinessId) businessId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.invitations.listPending(actor, businessId, page);
    return list(items, nextCursor);
  }

  /** revokeInvitation — memberships.invite */
  @Delete('businesses/:businessId/invitations/:invitationId')
  @HttpCode(200)
  async revokeInvitation(
    @CurrentActor() actor: Actor,
    @Param('businessId', BusinessId) businessId: string,
    @Param('invitationId', new ZodPipe(z.uuid())) invitationId: string,
  ) {
    return ok(await this.invitations.revoke(actor, businessId, invitationId));
  }

  /** acceptInvitation — verified invitee whose identity matches the invited destination. */
  @Post('invitations/:token/accept')
  @HttpCode(201)
  @Idempotent('acceptInvitation')
  async acceptInvitation(@CurrentActor() actor: Actor, @Param('token', new ZodPipe(z.string().min(1).max(512))) token: string) {
    return ok(await this.invitations.accept(actor, token));
  }
}
