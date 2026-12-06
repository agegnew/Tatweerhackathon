import { Body, Controller, HttpCode, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireActor } from '../../core/security/decorators';
import { OrderIntentInput, OrderIntentInputSchema } from './online-orders.schemas';
import { OnlineOrdersService } from './online-orders.service';

/** After-visit single-merchant online ordering (BE-025). */
@Controller('orders')
export class OnlineOrdersController {
  constructor(private readonly onlineOrders: OnlineOrdersService) {}

  /**
   * prepareOnlineOrder — customer or bound guest; idempotent (the stored replay never re-holds stock). Returns an
   * OrderIntent {checkout, quoteId, paymentRequired:true}; the checkout ETag is the version to accept when paying.
   */
  @Post()
  @HttpCode(201)
  @RequireActor()
  @Idempotent('prepareOnlineOrder')
  async prepareOnlineOrder(
    @CurrentActor() actor: Actor,
    @Body(new ZodPipe(OrderIntentInputSchema)) body: OrderIntentInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const intent = await this.onlineOrders.prepare(actor, body);
    setEtag(res, intent.checkout.version);
    return ok(intent);
  }
}
