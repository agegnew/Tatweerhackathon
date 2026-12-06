import { Module } from '@nestjs/common';
import { FollowsPrivacyContributor } from './follows.privacy';
import { FollowsController } from './follows.controller';
import { FollowsService } from './follows.service';

/** BE-026: follows (owns `follows`). Independent from communication consent (notifications feature). */
@Module({
  controllers: [FollowsController],
  providers: [FollowsService, FollowsPrivacyContributor],
  exports: [FollowsService],
})
export class FollowsModule {}
