import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobRegistry } from '../../core/jobs/job-registry';
import { ConsumerRegistry } from '../../core/messaging/consumer-registry';
import { OFFERS_END_JOB, OffersService } from './offers.service';

/**
 * Asynchronous inputs of offers:
 * - `checkout.expired` / `checkout.cancelled` (airpay) { checkoutId } → RESERVED usages RELEASED;
 * - `order.confirmed` (orders, published in the payment finalization) { checkoutId } → RESERVED usages APPLIED.
 * Both are idempotent status guards (consumer inbox + `status = 'RESERVED'`). Capacity accounting never waits for
 * them: OfferStore.usageCounts already ignores reservations of dead checkouts.
 * - job `offers.end-expired` persists ENDED for offers whose current terms ended.
 */
@Injectable()
export class OffersConsumers implements OnModuleInit {
  constructor(
    private readonly registry: ConsumerRegistry,
    private readonly jobs: JobRegistry,
    private readonly offers: OffersService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      name: 'offers.usage-lifecycle',
      eventTypes: ['checkout.expired', 'checkout.cancelled', 'order.confirmed'],
      handle: async (event) => {
        const checkoutId = String((event.payload as { checkoutId?: unknown }).checkoutId ?? '');
        if (event.type === 'order.confirmed') await this.offers.applyUsages(checkoutId);
        else await this.offers.releaseUsages(checkoutId);
      },
    });
    this.jobs.register({ name: OFFERS_END_JOB, intervalMs: 60_000, run: async () => void (await this.offers.endExpiredOffers()) });
  }
}
