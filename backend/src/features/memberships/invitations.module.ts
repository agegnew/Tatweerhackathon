import { Module } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { UsersModule } from '../users/users.module';
import { DevInvitationInboxController } from './dev-invitation-inbox.controller';
import { DevInboxInvitationDelivery, DisabledInvitationDelivery, InvitationDelivery } from './invitation-delivery';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { MembershipsModule } from './memberships.module';

/**
 * Employee invitations (BE-004). Separate from MembershipsModule because it needs UsersService for the
 * verified-identity match, and UsersModule already imports MembershipsModule.
 */
@Module({
  imports: [MembershipsModule, UsersModule],
  controllers: [InvitationsController, DevInvitationInboxController],
  providers: [
    InvitationsService,
    {
      provide: InvitationDelivery,
      inject: [AppConfig],
      // Contact delivery follows the OTP adapter choice; production configuration refuses dev-inbox.
      useFactory: (config: AppConfig) =>
        config.env.OTP_PROVIDER === 'dev-inbox' ? new DevInboxInvitationDelivery() : new DisabledInvitationDelivery(),
    },
  ],
  exports: [InvitationsService, InvitationDelivery],
})
export class InvitationsModule {}
