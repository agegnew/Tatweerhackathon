import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { MeController } from './me.controller';
import { AccountPrivacyContributor } from './privacy/account.privacy';
import { PrivacyRequestsController } from './privacy/privacy.controller';
import { PrivacyRequestsService } from './privacy/privacy-requests.service';
import { UsersService } from './users.service';

/** Owns users and user_identities; BE-036 data-subject requests (privacy_requests) and the retention sweep. */
@Module({
  imports: [MembershipsModule],
  controllers: [MeController, PrivacyRequestsController],
  providers: [UsersService, PrivacyRequestsService, AccountPrivacyContributor],
  exports: [UsersService, PrivacyRequestsService],
})
export class UsersModule {}
