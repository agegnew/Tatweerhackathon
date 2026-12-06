import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { isUuid } from '../rewards/paging';
import { ChallengeProgressService } from './challenge-progress.service';

export const CHALLENGE_PROGRESS_CONSUMER = 'challenges.progress';

/**
 * Challenge progress consumer (guide §3 rule 9, §4 contracts). `passport.stamp.awarded` / `.reversed` carry
 * `{ userId, programId }`; `refund.succeeded` carries `{ orderId }` (a partial refund can drop a purchase below a
 * version's minimum spend without reversing the stamp). Payloads are only hints: progress is recomputed from
 * current passport facts inside the dispatcher's transaction, so redelivery and reordering converge.
 */
@Injectable()
export class ChallengeEventConsumers implements OnModuleInit {
  private readonly logger = new Logger('ChallengeConsumers');

  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly progress: ChallengeProgressService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: CHALLENGE_PROGRESS_CONSUMER,
      eventTypes: ['passport.stamp.awarded', 'passport.stamp.reversed', 'refund.succeeded'],
      handle: (event) => this.handle(event),
    });
  }

  private async handle(event: DomainEvent): Promise<void> {
    const p = event.payload as { userId?: unknown; programId?: unknown; orderId?: unknown };
    if (event.type === 'refund.succeeded') {
      if (isUuid(p.orderId)) await this.progress.evaluateForOrder(p.orderId);
      return;
    }
    if (!isUuid(p.userId) || !isUuid(p.programId)) {
      this.logger.warn(`ignoring ${event.type} ${event.eventId}: payload lacks userId/programId`);
      return;
    }
    await this.progress.evaluateUser(p.userId, p.programId);
  }
}
