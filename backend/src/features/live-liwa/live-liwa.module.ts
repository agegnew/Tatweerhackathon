import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { FeedService } from './feed.service';
import { LiveLiwaConsumers } from './live-liwa.consumers';
import { BusinessPostsController, FeedController, PublicPostsController } from './posts.controller';
import { PostsService } from './posts.service';

/**
 * BE-024 Live Liwa: merchant posts (owns `posts`) and the public feed. Consumes `moderation.decided`
 * (resourceType POST); runs job `live-liwa.expire-posts`. Exports PostsService and FeedService.
 */
@Module({
  imports: [MembershipsModule, MediaModule],
  controllers: [BusinessPostsController, FeedController, PublicPostsController],
  providers: [PostsService, FeedService, LiveLiwaConsumers],
  exports: [PostsService, FeedService],
})
export class LiveLiwaModule {}
