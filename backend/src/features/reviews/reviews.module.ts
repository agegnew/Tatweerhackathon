import { Module } from '@nestjs/common';
import { ReviewsPrivacyContributor } from './reviews.privacy';
import { MembershipsModule } from '../memberships/memberships.module';
import { ReviewEventConsumers } from './reviews.consumers';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';

/**
 * BE-019 transaction-linked reviews and seller replies. Owns reviews, review_revisions and review_replies.
 * Publishes review.created; consumes moderation.decided (explicit HIDE/RESTORE only).
 */
@Module({
  imports: [MembershipsModule],
  controllers: [ReviewsController],
  providers: [ReviewsService, ReviewEventConsumers, ReviewsPrivacyContributor],
  exports: [ReviewsService],
})
export class ReviewsModule {}
