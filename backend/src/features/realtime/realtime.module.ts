import { Module } from '@nestjs/common';
import { RealtimePrivacyContributor } from './realtime.privacy';
import { AirpayModule } from '../airpay/airpay.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';

/**
 * BE-013 realtime connection tickets (REST-issued, hashed, single-use, 60 s). No WebSocket gateway is bundled: REST
 * status reads remain authoritative; a future gateway authenticates connections with RealtimeService.consume.
 */
@Module({
  imports: [MembershipsModule, AirpayModule],
  controllers: [RealtimeController],
  providers: [RealtimeService, RealtimePrivacyContributor],
  exports: [RealtimeService],
})
export class RealtimeModule {}
