import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, RawBodyRequest, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireActor, RequireUser, SkipCsrf } from '../../core/security/decorators';
import { PaymentAttemptsService } from './payment-attempts.service';
import { PaymentRecoveryService } from './payment-recovery.service';
import { ProviderWebhooksService } from './provider-webhooks.service';
import { ReconciliationService } from './reconciliation.service';

const PaymentInput = z.strictObject({
  method: z.enum(['CASH', 'EXTERNAL_CARD', 'PROVIDER_CARD', 'APPLE_PAY', 'GOOGLE_PAY', 'DEMO_WALLET']),
  acceptedVersion: z.number().int().min(1).max(1_000_000),
  // Same-origin relative path only: a provider return is never proof of payment and never an open redirect.
  returnPath: z
    .string()
    .max(500)
    .regex(/^\/(?![/\\])[\x21-\x7e]*$/, 'returnPath must be a same-origin path')
    .optional(),
});
const ManualPaymentInput = z.strictObject({
  method: z.enum(['CASH', 'EXTERNAL_CARD']),
  paymentAttemptId: z.uuid().optional(),
  tenderedMinor: z.number().int().min(0).max(9_000_000_000_000).optional(),
  terminalReference: z.string().trim().min(1).max(200).optional(),
  handoverConfirmed: z.literal(true),
  acceptedVersion: z.number().int().min(1).max(1_000_000),
});
const CancelInput = z.strictObject({ reason: z.string().trim().min(1).max(1000) });
const ReconciliationQuery = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

function pathOf(req: Request): string {
  return req.originalUrl.split('?')[0];
}

/** Payment attempts, manual confirmation, cancellation, provider webhooks and reconciliation (BE-012, BE-013). */
@Controller()
export class PaymentsController {
  constructor(
    private readonly attempts: PaymentAttemptsService,
    private readonly webhooks: ProviderWebhooksService,
    private readonly reconciliation: ReconciliationService,
    private readonly recovery: PaymentRecoveryService,
  ) {}

  /**
   * createPaymentAttempt — bound payer. Idempotency-Key is handled by the service (not the interceptor) so the
   * provider call never runs inside a database transaction.
   */
  @Post('checkouts/:checkoutId/payment-attempts')
  @RequireActor()
  async createPaymentAttempt(
    @CurrentActor() actor: Actor,
    @Param('checkoutId') checkoutId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodPipe(PaymentInput)) body: z.infer<typeof PaymentInput>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.attempts.create(actor, checkoutId, key, body, pathOf(req));
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** getPaymentAttempt — bound payer or branch-scoped staff. */
  @Get('payment-attempts/:paymentAttemptId')
  @RequireActor()
  async getPaymentAttempt(@CurrentActor() actor: Actor, @Param('paymentAttemptId') attemptId: string) {
    return ok(await this.attempts.get(actor, attemptId));
  }

  /** confirmManualPayment — payments.confirm_manual; the replay body (receipt claim proof) is stored encrypted. */
  @Post('businesses/:businessId/checkouts/:checkoutId/confirm-manual-payment')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('confirmManualPayment', { sensitive: true })
  async confirmManualPayment(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('checkoutId') checkoutId: string,
    @Body(new ZodPipe(ManualPaymentInput)) body: z.infer<typeof ManualPaymentInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.attempts.confirmManual(actor, businessId, checkoutId, body);
    setEtag(res, result.checkout.version);
    return ok(result);
  }

  /** cancelCheckout — bound payer or authorized merchant; blocked while a provider payment is unresolved. */
  @Post('checkouts/:checkoutId/cancel')
  @HttpCode(201)
  @RequireActor()
  @Idempotent('cancelCheckout')
  async cancelCheckout(
    @CurrentActor() actor: Actor,
    @Param('checkoutId') checkoutId: string,
    @Body(new ZodPipe(CancelInput)) body: z.infer<typeof CancelInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const checkout = await this.attempts.cancelCheckout(actor, checkoutId, body.reason);
    setEtag(res, checkout.version);
    return ok(checkout);
  }

  /**
   * issuePayerReceiptClaim — the bound guest payer of a PAID checkout gets the one-time receipt-claim proof (B3), to
   * save a card/wallet purchase to a passport. The replay body (claim secret) is stored encrypted.
   */
  @Post('checkouts/:checkoutId/receipt-claim')
  @HttpCode(201)
  @RequireActor()
  @Idempotent('issuePayerReceiptClaim', { sensitive: true })
  async issuePayerReceiptClaim(@CurrentActor() actor: Actor, @Param('checkoutId') checkoutId: string) {
    return ok(await this.attempts.issuePayerReceiptClaim(actor, checkoutId));
  }

  /** ingestPaymentWebhook — verified provider signature over the raw body; never a client confirmation API. */
  @Post('webhooks/payments/:provider')
  @HttpCode(200)
  @SkipCsrf()
  async ingestPaymentWebhook(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>) {
    return ok(await this.webhooks.ingest(provider.slice(0, 512), req.rawBody, req.headers, req.ip));
  }

  /** listReconciliation — region.payments.support. */
  @Get('admin/regions/:regionId/reconciliation-cases')
  @RequireUser()
  async listReconciliation(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Query(new ZodPipe(ReconciliationQuery)) query: z.infer<typeof ReconciliationQuery>,
  ) {
    const page = await this.reconciliation.list(actor, regionId, query);
    return list(page.items, page.nextCursor);
  }

  /** recheckPayment — region.payments.support; provider inspection outside transactions; 202. */
  @Post('admin/regions/:regionId/reconciliation-cases/:caseId/recheck')
  @RequireUser()
  async recheckPayment(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Param('caseId') caseId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.recovery.recheck(actor, regionId, caseId, key, pathOf(req));
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
