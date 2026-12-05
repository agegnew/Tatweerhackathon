import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { DevInboxOtpProvider, DisabledOtpProvider, OtpProvider } from './otp/otp-provider';

@Global()
@Module({
  providers: [
    {
      provide: OtpProvider,
      inject: [AppConfig],
      useFactory: (config: AppConfig) =>
        config.env.OTP_PROVIDER === 'dev-inbox' ? new DevInboxOtpProvider() : new DisabledOtpProvider(),
    },
  ],
  exports: [OtpProvider],
})
export class IntegrationsModule {}
