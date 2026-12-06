import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRegistry } from '../../core/jobs/job-registry';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { EventsService } from './events.service';

export const EVENTS_MARK_ENDED_JOB = 'events.mark-ended';

/**
 * Asynchronous inputs of Return to Liwa events:
 * - `moderation.decided` (producer: moderation) { reportId, resourceType: 'EVENT', resourceId, decision, regionId }
 *   → HIDE/RESTORE overlay, idempotent and ordering-safe.
 * - job `events.mark-ended` persists ENDED for published events that are over (reads never depend on it).
 */
@Injectable()
export class EventsConsumers implements OnModuleInit {
  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly events: EventsService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'events.moderation-decisions',
      eventTypes: ['moderation.decided'],
      handle: (event) => this.events.applyModerationDecision(event),
    });
    this.jobs.register({ name: EVENTS_MARK_ENDED_JOB, intervalMs: 60_000, run: async () => void (await this.events.markEndedEvents()) });
  }
}
