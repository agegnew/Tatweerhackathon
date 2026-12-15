import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { DevOtpInboxController } from './otp/dev-otp-inbox.controller';
import { DevInboxOtpProvider, DisabledOtpProvider, OtpProvider } from './otp/otp-provider';
import { FishAudio } from './voice/fish-audio';

@Global()
@Module({
  controllers: [DevOtpInboxController],
  providers: [
    FishAudio,
    {
      provide: OtpProvider,
      inject: [AppConfig],
      useFactory: (config: AppConfig) =>
        config.env.OTP_PROVIDER === 'dev-inbox' ? new DevInboxOtpProvider() : new DisabledOtpProvider(),
    },
  ],
  exports: [OtpProvider, FishAudio],
})
export class IntegrationsModule {}
