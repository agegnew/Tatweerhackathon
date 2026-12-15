import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { requireIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireActor, RequireUser } from '../../core/security/decorators';
import { CheckoutsService } from './checkouts.service';

/**
 * CheckoutInput: strict — client prices, totals or discounts are rejected as unknown fields (server-authoritative
 * pricing, BR-005).
 */
export const CheckoutInputSchema = z.strictObject({
  branchId: z.uuid(),
  lines: z
    .array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().min(1).max(1000) }))
    .min(1)
    .max(50),
  offerId: z.uuid().optional(),
  rewardGrantId: z.uuid().optional(),
});
const ClaimInput = z.strictObject({
  acceptedVersion: z.number().int().min(1).max(1_000_000),
  confirmedMerchantAndTotal: z.literal(true),
});
const TokenParam = z.string().min(1).max(512);
const ListCheckoutsQuery = z.strictObject({
  status: z.string().max(200).optional(),
  source: z.string().max(50).optional(),
  branchId: z.uuid().optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** AirPay checkout composition, QR links and payer binding (BE-010, BE-011). */
@Controller()
export class CheckoutsController {
  constructor(private readonly checkouts: CheckoutsService) {}

  /** createCheckout — checkout.create, branch scope; DRAFT with server prices. */
  @Post('businesses/:businessId/checkouts')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createCheckout')
  async createCheckout(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(CheckoutInputSchema)) body: z.infer<typeof CheckoutInputSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const checkout = await this.checkouts.create(actor, businessId, body);
    setEtag(res, checkout.version);
    return ok(checkout);
  }

  /** editCheckout — DRAFT only, If-Match required. */
  @Patch('businesses/:businessId/checkouts/:checkoutId')
  @RequireUser()
  async editCheckout(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('checkoutId') checkoutId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(CheckoutInputSchema)) body: z.infer<typeof CheckoutInputSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const checkout = await this.checkouts.edit(actor, businessId, checkoutId, requireIfMatch(ifMatch), body);
    setEtag(res, checkout.version);
    return ok(checkout);
  }

  /**
   * listBusinessCheckouts — checkout.read, branch scope (B2): recent checkouts, newest first, to resume a sale on
   * another device. `status` and `source` take comma-separated values; `source` defaults to IN_STORE.
   */
  @Get('businesses/:businessId/checkouts')
  @RequireUser()
  async listBusinessCheckouts(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(ListCheckoutsQuery)) query: z.infer<typeof ListCheckoutsQuery>,
  ) {
    const page = await this.checkouts.listForBusiness(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** getMerchantCheckout — checkout.read, branch scope. */
  @Get('businesses/:businessId/checkouts/:checkoutId')
  @RequireUser()
  async getMerchantCheckout(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('checkoutId') checkoutId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const checkout = await this.checkouts.getForMerchant(actor, businessId, checkoutId);
    setEtag(res, checkout.version);
    return ok(checkout);
  }

  /** openCheckout — reserve, freeze terms, issue the QR link (the replay body is stored encrypted). */
  @Post('businesses/:businessId/checkouts/:checkoutId/open')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('openCheckout', { sensitive: true })
  async openCheckout(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('checkoutId') checkoutId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const opened = await this.checkouts.open(actor, businessId, checkoutId, requireIfMatch(ifMatch));
    setEtag(res, opened.checkout.version);
    return ok(opened);
  }

  /** refreshCheckoutLink — new link for an OPEN, unclaimed checkout; never extends the reservation. */
  @Post('businesses/:businessId/checkouts/:checkoutId/refresh-link')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('refreshCheckoutLink', { sensitive: true })
  async refreshCheckoutLink(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Param('checkoutId') checkoutId: string) {
    return ok(await this.checkouts.refreshLink(actor, businessId, checkoutId));
  }

  /** resolveCheckoutLink — public preview of a QR link (no money movement, no payer binding). */
  @Get('checkout-links/:token')
  async resolveCheckoutLink(@CurrentActor() actor: Actor, @Param('token', new ZodPipe(TokenParam)) token: string) {
    return ok(await this.checkouts.resolveLink(actor, token));
  }

  /** claimCheckout — binds exactly one payer (user, else guest session). */
  @Post('checkout-links/:token/claim')
  @HttpCode(201)
  @RequireActor()
  @Idempotent('claimCheckout')
  async claimCheckout(
    @CurrentActor() actor: Actor,
    @Param('token', new ZodPipe(TokenParam)) token: string,
    @Body(new ZodPipe(ClaimInput)) body: z.infer<typeof ClaimInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const checkout = await this.checkouts.claim(actor, token, body.acceptedVersion);
    setEtag(res, checkout.version);
    return ok(checkout);
  }

  /** getPayerCheckout — the bound payer only. */
  @Get('checkouts/:checkoutId')
  @RequireActor()
  async getPayerCheckout(@CurrentActor() actor: Actor, @Param('checkoutId') checkoutId: string, @Res({ passthrough: true }) res: Response) {
    const checkout = await this.checkouts.getForPayer(actor, checkoutId);
    setEtag(res, checkout.version);
    return ok(checkout);
  }
}
