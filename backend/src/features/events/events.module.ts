import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { EventsConsumers } from './events.consumers';
import { BusinessEventsController, PublicEventsController, RegionalEventsController } from './events.controller';
import { EventsService } from './events.service';

/**
 * BE-028 Return to Liwa events (owns `events`): merchant and regional organizers, public discovery.
 * Consumes `moderation.decided` (resourceType EVENT); runs job `events.mark-ended`. Exports EventsService.
 * Offers ("future offers") are owned by the offers feature; events never create marketing subscriptions.
 */
@Module({
  imports: [MembershipsModule, BusinessesModule],
  controllers: [PublicEventsController, BusinessEventsController, RegionalEventsController],
  providers: [EventsService, EventsConsumers],
  exports: [EventsService],
})
export class EventsModule {}
