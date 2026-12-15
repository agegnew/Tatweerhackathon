import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AppConfig } from '../../core/config/app-config';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { PaymentProvider } from '../../core/integrations/payments/payment-provider';
import { SimulatorPaymentProvider } from '../../core/integrations/payments/simulator-payment-provider';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireActor } from '../../core/security/decorators';
import { CheckoutsService } from '../airpay/checkouts.service';
import { isUuid } from '../memberships/access.service';
import { ProviderWebhooksService } from './provider-webhooks.service';

const CompleteInput = z.strictObject({ outcome: z.enum(['SUCCEEDED', 'FAILED', 'CANCELLED']) });

/**
 * Demo-only driver of the deterministic payment simulator (D-IMPL-06; not part of the public API contract).
 * It stands in for the hosted payment page: the bound payer chooses the simulated outcome and the server delivers a
 * correctly signed provider webhook through the SAME verified ingestion path — it is not a client success API.
 * Hidden (404) unless DEMO_FEATURES_ENABLED, a non-production-like APP_ENV and PAYMENT_PROVIDER=simulator.
 */
@Controller('demo/payment-simulator')
export class DemoPaymentSimulatorController {
  constructor(
    private readonly config: AppConfig,
    private readonly db: Db,
    private readonly provider: PaymentProvider,
    private readonly checkouts: CheckoutsService,
    private readonly webhooks: ProviderWebhooksService,
  ) {}

  @Post('attempts/:attemptId/complete')
  @HttpCode(201)
  @RequireActor()
  async complete(@CurrentActor() actor: Actor, @Param('attemptId') attemptId: string, @Body(new ZodPipe(CompleteInput)) body: z.infer<typeof CompleteInput>) {
    const sim = this.provider;
    if (!this.config.demoEnabled || this.config.isProductionLike || !(sim instanceof SimulatorPaymentProvider)) throw Errors.notFound();
    if (!isUuid(attemptId)) throw Errors.notFound('Payment attempt not found');
    const a = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE id = $1 AND provider = $2`, [attemptId, sim.name]);
    const c = a ? await this.db.one(`SELECT * FROM checkouts WHERE id = $1`, [a.checkout_id]) : null;
    if (!a || !c || !this.checkouts.isBoundPayer(actor, c)) throw Errors.notFound('Payment attempt not found');
    if (!a.provider_reference) throw Errors.conflict('PAYMENT_NOT_STARTED', 'The simulated payment has not reached the provider yet');
    // A real hosted payment page answers once: a second, contradictory outcome for a finished attempt would only
    // produce a reconciliation case (the webhook path records every provider capture truthfully, never applies it).
    if (a.status !== 'CREATED' && a.status !== 'PENDING') {
      throw Errors.conflict('PAYMENT_STATE_CONFLICT', 'This simulated payment already has an outcome; start a new payment to try again', [
        { status: a.status },
      ]);
    }
    sim.settle(a.provider_reference, body.outcome);
    const hook = sim.webhookFor(a.provider_reference, body.outcome);
    return ok(await this.webhooks.ingest(sim.name, Buffer.from(hook.rawBody, 'utf8'), hook.headers, actor.ip));
  }
}
