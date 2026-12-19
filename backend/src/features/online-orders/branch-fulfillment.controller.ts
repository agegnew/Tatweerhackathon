import { Body, Controller, Get, Header, Param, Put } from '@nestjs/common';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { FulfillmentOptions, FulfillmentOptionsSchema } from './online-orders.schemas';
import { OnlineOrdersService } from './online-orders.service';

/**
 * How a branch hands over online orders: pickup, its own delivery, and the delivery fee. Its own routes because the
 * contract's Branch is closed to new fields (not in the public contract yet).
 */
@Controller('businesses/:businessId')
export class BranchFulfillmentController {
  constructor(private readonly onlineOrders: OnlineOrdersService) {}

  /** Public; never cached, so a shop that stops delivering is not offered for delivery a minute later. */
  @Get('branches/:branchId/fulfillment')
  @Header('Cache-Control', 'no-store')
  async get(@Param('businessId') businessId: string, @Param('branchId') branchId: string) {
    return ok(await this.onlineOrders.publicOptions(businessId, branchId));
  }

  @Get('management/branches/:branchId/fulfillment')
  @RequireUser()
  async getManaged(@CurrentActor() actor: Actor, @Param('businessId') businessId: string, @Param('branchId') branchId: string) {
    return ok(await this.onlineOrders.managedOptions(actor, businessId, branchId));
  }

  @Put('branches/:branchId/fulfillment')
  @RequireUser()
  async put(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('branchId') branchId: string,
    @Body(new ZodPipe(FulfillmentOptionsSchema)) body: FulfillmentOptions,
  ) {
    return ok(await this.onlineOrders.setOptions(actor, businessId, branchId, body));
  }
}
