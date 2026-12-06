import { Module } from '@nestjs/common';
import { NotificationProviderModule } from '../../core/integrations/notifications/notification-provider.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { ConsentsController, UnsubscribeController } from './consents.controller';
import { ConsentsService } from './consents.service';
import { NotificationDeliveryService } from './delivery.service';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';
import { MerchantNewslettersController, RegionalNewslettersController } from './newsletters.controller';
import { NewslettersService } from './newsletters.service';
import { NotificationsPrivacyContributor } from './notifications.privacy';
import { TransactionalNotificationsConsumer } from './transactional.consumer';
import { UnsubscribeTokens } from './unsubscribe-token';

/**
 * BE-026/BE-027: communication consent, consent evidence, in-app inbox, transactional notices, merchant and
 * regional newsletters, delivery worker and suppressions. Owns communication_consents, consent_events,
 * notification_campaigns, notifications and notification_suppressions.
 */
@Module({
  imports: [MembershipsModule, NotificationProviderModule],
  controllers: [
    ConsentsController,
    UnsubscribeController,
    InboxController,
    MerchantNewslettersController,
    RegionalNewslettersController,
  ],
  providers: [
    UnsubscribeTokens,
    ConsentsService,
    InboxService,
    NewslettersService,
    NotificationDeliveryService,
    TransactionalNotificationsConsumer,
    NotificationsPrivacyContributor,
  ],
  exports: [ConsentsService, InboxService, NewslettersService, NotificationDeliveryService],
})
export class NotificationsModule {}
