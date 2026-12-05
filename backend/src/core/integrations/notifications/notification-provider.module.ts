import { Module } from '@nestjs/common';
import { AppConfig } from '../../config/app-config';
import { DevRecordingNotificationProvider, DisabledNotificationProvider, NotificationProvider } from './notification-provider';

/**
 * Only the recording dev adapter exists (D-IMPL-06; live providers are D-009 OPEN-LIVE). Production-like
 * environments get the disabled adapter, which fails closed instead of sending anything.
 */
export function notificationProviderFor(config: AppConfig): NotificationProvider {
  return config.isProductionLike || config.env.NODE_ENV === 'production'
    ? new DisabledNotificationProvider()
    : new DevRecordingNotificationProvider();
}

/** NotificationProvider binding, imported by the notifications feature. */
@Module({
  providers: [{ provide: NotificationProvider, inject: [AppConfig], useFactory: notificationProviderFor }],
  exports: [NotificationProvider],
})
export class NotificationProviderModule {}
