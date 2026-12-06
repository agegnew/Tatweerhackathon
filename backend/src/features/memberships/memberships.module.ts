import { Module } from '@nestjs/common';
import { MembershipsPrivacyContributor } from './memberships.privacy';
import { AccessService } from './access.service';
import { MembershipsController } from './memberships.controller';
import { MembershipsService } from './memberships.service';

/**
 * Scoped access resolution plus membership management (BE-004). Invitations live in InvitationsModule
 * (it needs UsersService, and UsersModule already imports this module). Every decision goes through
 * AccessService.
 */
@Module({
  controllers: [MembershipsController],
  providers: [AccessService, MembershipsService, MembershipsPrivacyContributor],
  exports: [AccessService, MembershipsService],
})
export class MembershipsModule {}
