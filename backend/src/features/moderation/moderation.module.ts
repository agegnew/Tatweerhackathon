import { Module } from '@nestjs/common';
import { MembershipsModule } from '../memberships/memberships.module';
import { ContentResolver } from './content-resolver';
import { ModerationAdminController, ReportsController } from './moderation.controller';
import { ModerationService } from './moderation.service';

/**
 * Content reports and regional moderation (BE-035). Owns moderation_reports and moderation_decisions.
 * Publishes `moderation.decided` { reportId, resourceType, resourceId, decision, regionId }.
 */
@Module({
  imports: [MembershipsModule],
  controllers: [ReportsController, ModerationAdminController],
  providers: [ModerationService, ContentResolver],
  exports: [ModerationService],
})
export class ModerationModule {}
