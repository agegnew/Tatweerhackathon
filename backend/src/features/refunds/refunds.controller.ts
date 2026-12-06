import { Body, Controller, Get, Headers, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RecentAuth, RequireActor, RequireUser } from '../../core/security/decorators';
import { RefundsService } from './refunds.service';

const MAX_MINOR = 9_000_000_000_000;

const RefundLineInput = z.strictObject({
  orderLineId: z.uuid().optional(),
  kind: z.enum(['MERCHANDISE', 'DELIVERY', 'FEE']),
  quantity: z.number().int().min(1).max(1000).optional(),
  amountMinor: z.number().int().min(0).max(MAX_MINOR),
});
const RefundInput = z.strictObject({
  lines: z.array(RefundLineInput).min(1).max(50),
  reason: z.string().trim().min(3).max(1000),
  restockPolicy: z.enum(['NONE', 'INSPECT', 'RESTOCK']),
});
const ManualRefundInput = z.strictObject({
  returnedMinor: z.number().int().min(0).max(MAX_MINOR),
  terminalRefundReference: z.string().max(200).optional(),
  cashReturnedConfirmed: z.literal(true).optional(),
  reason: z.string().trim().max(1000),
});
const UnappliedCaptureRefundInput = z.strictObject({
  paymentAttemptId: z.uuid(),
  amountMinor: z.number().int().min(0).max(MAX_MINOR),
  reason: z.string().trim().min(3).max(2000),
  originalMethodOnly: z.literal(true),
});

/** Refunds and compensation (BE-020). Request/confirmation bodies are not secret; replays are stored in clear. */
@Controller()
export class RefundsController {
  constructor(private readonly refunds: RefundsService) {}

  /** requestRefund — refunds.request on the order's branch; 202: a request is not a completed refund. */
  @Post('businesses/:businessId/orders/:orderId/refunds')
  @HttpCode(202)
  @RequireUser()
  @Idempotent('requestRefund')
  async requestRefund(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('orderId') orderId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodPipe(RefundInput)) body: z.infer<typeof RefundInput>,
  ) {
    return ok(await this.refunds.requestOrderRefund(actor, businessId, orderId, key, body));
  }

  /** getRefund — order owner / bound guest, staff with refunds.read, payer or region payment support (unapplied). */
  @Get('refunds/:refundId')
  @RequireActor()
  async getRefund(@CurrentActor() actor: Actor, @Param('refundId') refundId: string) {
    return ok(await this.refunds.get(actor, refundId));
  }

  /** confirmManualRefund — refunds.confirm_manual + recent authentication; cash/terminal refunds only. */
  @Post('businesses/:businessId/refunds/:refundId/confirm-manual-return')
  @HttpCode(201)
  @RequireUser()
  @RecentAuth()
  @Idempotent('confirmManualRefund')
  async confirmManualRefund(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('refundId') refundId: string,
    @Body(new ZodPipe(ManualRefundInput)) body: z.infer<typeof ManualRefundInput>,
  ) {
    return ok(await this.refunds.confirmManualReturn(actor, businessId, refundId, body));
  }

  /** refundUnappliedCapture — region.payments.refund + recent authentication + case in the admin's region; 202. */
  @Post('admin/regions/:regionId/reconciliation-cases/:caseId/refund')
  @HttpCode(202)
  @RequireUser()
  @RecentAuth()
  @Idempotent('refundUnappliedCapture')
  async refundUnappliedCapture(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Param('caseId') caseId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodPipe(UnappliedCaptureRefundInput)) body: z.infer<typeof UnappliedCaptureRefundInput>,
  ) {
    return ok(await this.refunds.refundUnappliedCapture(actor, regionId, caseId, key, body));
  }
}
