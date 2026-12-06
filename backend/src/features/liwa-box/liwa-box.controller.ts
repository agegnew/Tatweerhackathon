import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireActor, RequireUser } from '../../core/security/decorators';
import { BoxReservationsService } from './box-reservations.service';
import {
  BoxFulfillmentInput,
  BoxFulfillmentInputSchema,
  BoxOrderInput,
  BoxOrderInputSchema,
  OrderGroupListQuery,
  OrderGroupListQuerySchema,
} from './liwa-box.schemas';
import { OrderGroupsService } from './order-groups.service';

/** Liwa Box checkout, order groups and assigned box fulfillment (BE-031). Group reads are private (no-store). */
@Controller()
export class LiwaBoxController {
  constructor(
    private readonly reservations: BoxReservationsService,
    private readonly groups: OrderGroupsService,
  ) {}

  /**
   * prepareBoxOrder — customer or bound guest; idempotent (a replay never re-reserves). Reserves the accepted quote's
   * whole box atomically and returns an OrderIntent; the checkout ETag is the version to accept when paying.
   */
  @Post('campaigns/:campaignId/orders')
  @HttpCode(201)
  @RequireActor()
  @Idempotent('prepareBoxOrder')
  async prepareBoxOrder(
    @CurrentActor() actor: Actor,
    @Param('campaignId') campaignId: string,
    @Body(new ZodPipe(BoxOrderInputSchema)) body: BoxOrderInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const intent = await this.reservations.prepare(actor, campaignId, body);
    setEtag(res, intent.checkout.version);
    return ok(intent);
  }

  /** getOrderGroup — the group buyer or an assigned fulfillment operator. */
  @Get('order-groups/:orderGroupId')
  @RequireActor()
  @Header('Cache-Control', 'no-store')
  async getOrderGroup(@CurrentActor() actor: Actor, @Param('orderGroupId') orderGroupId: string) {
    return ok(await this.groups.getForActor(actor, orderGroupId));
  }

  /** listAssignedBoxFulfillments — region.fulfillment.read + campaign assignment. */
  @Get('admin/regions/:regionId/order-groups')
  @RequireUser()
  @Header('Cache-Control', 'no-store')
  async listAssignedBoxFulfillments(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Query(new ZodPipe(OrderGroupListQuerySchema)) query: OrderGroupListQuery,
  ) {
    const page = await this.groups.listAssigned(actor, regionId, query);
    return list(page.items, page.nextCursor);
  }

  /** advanceBoxFulfillment — region.fulfillment.operate + campaign assignment; idempotent (sensitive replay). */
  @Post('admin/regions/:regionId/order-groups/:orderGroupId/fulfillment')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('advanceBoxFulfillment', { sensitive: true })
  async advanceBoxFulfillment(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Param('orderGroupId') orderGroupId: string,
    @Body(new ZodPipe(BoxFulfillmentInputSchema)) body: BoxFulfillmentInput,
  ) {
    return ok(await this.groups.advance(actor, regionId, orderGroupId, body));
  }
}
