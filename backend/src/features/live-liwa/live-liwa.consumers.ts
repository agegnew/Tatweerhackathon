import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRegistry } from '../../core/jobs/job-registry';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { PostsService } from './posts.service';

export const POSTS_EXPIRE_JOB = 'live-liwa.expire-posts';

/**
 * Asynchronous inputs of Live Liwa:
 * - `moderation.decided` (producer: moderation) { reportId, resourceType: 'POST', resourceId, decision, regionId }
 *   → HIDE/RESTORE overlay on the post, idempotent (consumer inbox + newer-decision guard).
 * - job `live-liwa.expire-posts` persists EXPIRED for ended windows (reads never depend on it).
 */
@Injectable()
export class LiveLiwaConsumers implements OnModuleInit {
  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly posts: PostsService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'live-liwa.moderation-decisions',
      eventTypes: ['moderation.decided'],
      handle: (event) => this.posts.applyModerationDecision(event),
    });
    this.jobs.register({ name: POSTS_EXPIRE_JOB, intervalMs: 60_000, run: async () => void (await this.posts.expireEndedPosts()) });
  }
}
