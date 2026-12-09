import { Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { SettlementListQuery, SettlementListQuerySchema } from './settlement.types';
import { SettlementsService } from './settlements.service';

/**
 * Settlement statements and payout simulation (BE-032). Exactly the three contract operations; every response is a
 * simulated accounting record (`isSimulated: true`). There is deliberately no live release, payout or transfer route
 * (D-003/D-006 OPEN-LIVE). Reads are private (no-store).
 */
@Controller()
@RequireUser()
export class SettlementsController {
  constructor(private readonly settlements: SettlementsService) {}

  /** listMerchantSettlements — finance.read; own simulated contractual payout allocations. */
  @Get('businesses/:businessId/settlements')
  @Header('Cache-Control', 'no-store')
  async listMerchantSettlements(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(SettlementListQuerySchema)) query: SettlementListQuery,
  ) {
    const page = await this.settlements.listForBusiness(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** listRegionSettlements — region.campaigns.finance; regional simulated settlement obligations. */
  @Get('admin/regions/:regionId/settlements')
  @Header('Cache-Control', 'no-store')
  async listRegionSettlements(
    @CurrentActor() actor: Actor,
    @Param('regionId') regionId: string,
    @Query(new ZodPipe(SettlementListQuerySchema)) query: SettlementListQuery,
  ) {
    const page = await this.settlements.listForRegion(actor, regionId, query);
    return list(page.items, page.nextCursor);
  }

  /** simulateSettlementRelease — region.campaigns.finance + demo environment; records a simulated release only. */
  @Post('admin/regions/:regionId/settlements/:settlementId/simulate-release')
  @HttpCode(201)
  @Idempotent('simulateSettlementRelease')
  async simulateSettlementRelease(@CurrentActor() actor: Actor, @Param('regionId') regionId: string, @Param('settlementId') settlementId: string) {
    return ok(await this.settlements.simulateRelease(actor, regionId, settlementId));
  }
}
