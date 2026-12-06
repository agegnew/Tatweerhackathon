import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AppConfig } from '../../core/config/app-config';
import { Errors } from '../../core/http/errors';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { PaymentProvider } from '../../core/integrations/payments/payment-provider';
import { SimulatorPaymentProvider } from '../../core/integrations/payments/simulator-payment-provider';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { RefundSettlementService } from './refund-settlement.service';
import { RefundsService } from './refunds.service';
import { OPEN_STATUSES, toRefundDto } from './refund.types';

const CompleteInput = z.strictObject({ outcome: z.enum(['SUCCEEDED', 'FAILED']) });

/**
 * Demo-only driver of simulated provider REFUNDS (D-IMPL-06; not part of the public API contract), the refund
 * counterpart of the payment simulator driver. It records the simulated provider truth and then runs the SAME
 * authenticated inspection (`recheck`) used by the sync job — it is not a client success API. Only the refund's
 * operator (merchant with refunds.request / region payments refund) may drive it. Hidden (404) unless
 * DEMO_FEATURES_ENABLED, a non-production-like APP_ENV and PAYMENT_PROVIDER=simulator.
 */
@Controller('demo/payment-simulator')
export class DemoRefundSimulatorController {
  constructor(
    private readonly config: AppConfig,
    private readonly provider: PaymentProvider,
    private readonly refunds: RefundsService,
    private readonly settlement: RefundSettlementService,
  ) {}

  @Post('refunds/:refundId/complete')
  @HttpCode(201)
  @RequireUser()
  async complete(@CurrentActor() actor: Actor, @Param('refundId') refundId: string, @Body(new ZodPipe(CompleteInput)) body: z.infer<typeof CompleteInput>) {
    const sim = this.provider;
    if (!this.config.demoEnabled || this.config.isProductionLike || !(sim instanceof SimulatorPaymentProvider)) throw Errors.notFound();
    let r = await this.refunds.operatedRefund(actor, refundId);
    if (r.status === 'REQUESTED' && !r.provider_reference) {
      await this.settlement.submitToProvider(r.id);
      r = await this.refunds.operatedRefund(actor, refundId);
    }
    if (!OPEN_STATUSES.includes(r.status)) return ok(toRefundDto(r)); // already final: the provider truth is settled
    if (!r.provider_reference) throw Errors.conflict('REFUND_NOT_SUBMITTED', 'This refund has not reached the payment provider');
    sim.settleRefund(r.provider_reference, body.outcome);
    const after = await this.settlement.recheck(r.id);
    return ok(toRefundDto(after ?? r));
  }
}
