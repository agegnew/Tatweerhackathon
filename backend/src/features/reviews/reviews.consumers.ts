import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { ReviewsService } from './reviews.service';

/**
 * Applies explicit moderation decisions to reviews. Event contract (produced by the moderation workstream):
 * `moderation.decided` { reportId, resourceType: 'REVIEW', resourceId, decision: 'HIDE'|'RESTORE'|'DISMISS', regionId, reason? }.
 * Idempotent (consumer inbox + "newer than last applied decision" guard) and tolerant of reordering.
 */
@Injectable()
export class ReviewEventConsumers implements OnModuleInit {
  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly reviews: ReviewsService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'reviews.moderation-decisions',
      eventTypes: ['moderation.decided'],
      handle: (event) => this.reviews.applyModerationDecision(event),
    });
  }
}
