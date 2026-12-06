import { Module } from '@nestjs/common';
import { PassportPrivacyContributor } from './passport.privacy';
import { PassportEventConsumers } from './passport.consumers';
import { PassportController } from './passport.controller';
import { PassportService } from './passport.service';

/**
 * BE-016 persistent passport and purchase stamps. Owns passport_programs, passports and stamps.
 * Consumes order.completed / order.claimed / refund.succeeded; publishes passport.stamp.awarded / .reversed.
 */
@Module({
  controllers: [PassportController],
  providers: [PassportService, PassportEventConsumers, PassportPrivacyContributor],
  exports: [PassportService],
})
export class PassportModule {}
