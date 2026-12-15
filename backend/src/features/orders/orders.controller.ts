import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { requireIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RecentAuth, RequireActor, RequireUser } from '../../core/security/decorators';
import { OrdersService } from './orders.service';
import { ReceiptClaimsService } from './receipt-claims.service';

const MerchantOrdersQuery = z.strictObject({
  status: z.string().max(200).optional(),
  channel: z.enum(['IN_STORE', 'ONLINE', 'BOX']).optional(),
  branchId: z.uuid().optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const MyOrdersQuery = z.strictObject({ cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) });
const ClaimReceiptInput = z.strictObject({ claimToken: z.string().min(32).max(256) });
const IssueClaimInput = z.strictObject({ reason: z.string().trim().min(3).max(1000) });
const FulfillmentInput = z.strictObject({
  toStatus: z.enum(['PREPARING', 'READY', 'SHIPPED', 'COMPLETED', 'CANCELLED']),
  carrierReference: z.string().max(200).optional(),
  pickupToken: z.string().max(256).optional(),
  evidence: z.string().max(1000).optional(),
  reason: z.string().max(1000).optional(),
});

/** Orders, receipts, fulfillment and guest receipt claims (BE-011, BE-015). Sensitive reads stay no-store. */
@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly claims: ReceiptClaimsService,
  ) {}

  /** listMyOrders — own paid order history. */
  @Get('me/orders')
  @RequireUser()
  async listMyOrders(@CurrentActor() actor: Actor, @Query(new ZodPipe(MyOrdersQuery)) query: z.infer<typeof MyOrdersQuery>) {
    const page = await this.orders.listMine(actor, query);
    return list(page.items, page.nextCursor);
  }

  /** getOrder — owner, bound guest session (until claimed) or branch-scoped orders.read. */
  @Get('orders/:orderId')
  @RequireActor()
  async getOrder(@CurrentActor() actor: Actor, @Param('orderId') orderId: string, @Res({ passthrough: true }) res: Response) {
    const order = await this.orders.getForActor(actor, orderId);
    setEtag(res, order.version);
    return ok(order);
  }

  /** getReceipt — immutable digital receipt and refund history. */
  @Get('orders/:orderId/receipt')
  @RequireActor()
  async getReceipt(@CurrentActor() actor: Actor, @Param('orderId') orderId: string) {
    return ok(await this.orders.getReceipt(actor, orderId));
  }

  /** claimReceipt — verified login plus the one-time receipt claim secret. */
  @Post('orders/:orderId/claim')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('claimReceipt')
  async claimReceipt(
    @CurrentActor() actor: Actor,
    @Param('orderId') orderId: string,
    @Body(new ZodPipe(ClaimReceiptInput)) body: z.infer<typeof ClaimReceiptInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const order = await this.claims.claim(actor, orderId, body.claimToken);
    setEtag(res, order.version);
    return ok(order);
  }

  /** issueReceiptClaim — receipts.issue_claim + recent authentication; the proof is returned once (encrypted replay). */
  @Post('businesses/:businessId/checkouts/:checkoutId/receipt-claim')
  @HttpCode(201)
  @RecentAuth()
  @Idempotent('issueReceiptClaim', { sensitive: true })
  async issueReceiptClaim(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('checkoutId') checkoutId: string,
    @Body(new ZodPipe(IssueClaimInput)) body: z.infer<typeof IssueClaimInput>,
  ) {
    return ok(await this.claims.issueForMerchant(actor, businessId, checkoutId, body.reason));
  }

  /** previewReceiptClaim — claim proof holder; merchant/reference only, never consumes the proof. */
  @Get('receipt-claims/:token')
  @Header('Cache-Control', 'no-store')
  async previewReceiptClaim(@CurrentActor() actor: Actor, @Param('token') token: string) {
    return ok(await this.claims.preview(token, actor.ip));
  }

  /** listMerchantOrders — orders.read, branch-scoped. */
  @Get('businesses/:businessId/orders')
  @RequireUser()
  async listMerchantOrders(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(MerchantOrdersQuery)) query: z.infer<typeof MerchantOrdersQuery>,
  ) {
    const page = await this.orders.listForBusiness(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** advanceFulfillment — orders.fulfill, If-Match, idempotent. */
  @Post('businesses/:businessId/orders/:orderId/fulfillment')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('advanceFulfillment')
  async advanceFulfillment(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('orderId') orderId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(FulfillmentInput)) body: z.infer<typeof FulfillmentInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const expected = requireIfMatch(ifMatch);
    const order = await this.orders.advanceFulfillment(actor, businessId, orderId, expected, body);
    setEtag(res, order.version);
    return ok(order);
  }
}
