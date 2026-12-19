import { Controller, Get, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { AnalyticsService } from './analytics.service';
import { ReportQuery, ReportWindow } from './report-window';

const Uuid = new ZodPipe(z.uuid());
const Window = new ZodPipe(ReportQuery);

/** Reports are private aggregates: they keep the default Cache-Control: no-store. */
@Controller('businesses/:businessId/reports')
@RequireUser()
export class MerchantReportsController {
  constructor(private readonly analytics: AnalyticsService) {}

  /** getMerchantReports - analytics.read. */
  @Get()
  async getMerchantReports(@CurrentActor() actor: Actor, @Param('businessId', Uuid) businessId: string, @Query(Window) window: ReportWindow) {
    return ok(await this.analytics.merchantReport(actor, businessId, window));
  }
}

@Controller('admin/regions/:regionId/analytics')
@RequireUser()
export class RegionalAnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  /** getRegionalReports - region.analytics.read. */
  @Get()
  async getRegionalReports(@CurrentActor() actor: Actor, @Param('regionId', Uuid) regionId: string, @Query(Window) window: ReportWindow) {
    return ok(await this.analytics.regionalReport(actor, regionId, window));
  }
}

/** The admin Impact page (FE admin landing). Private aggregates: default Cache-Control: no-store. */
@Controller('admin/regions/:regionId/impact')
@RequireUser()
export class RegionalImpactController {
  constructor(private readonly analytics: AnalyticsService) {}

  /** getRegionalImpact - region.analytics.read. */
  @Get()
  async getRegionalImpact(@CurrentActor() actor: Actor, @Param('regionId', Uuid) regionId: string, @Query(Window) window: ReportWindow) {
    return ok(await this.analytics.regionalImpact(actor, regionId, window));
  }
}

/** The live wall: who sold what just now. Read every second or two, so it is never cached (default no-store). */
@Controller('admin/regions/:regionId/live-sales')
@RequireUser()
export class LiveSalesController {
  constructor(private readonly analytics: AnalyticsService) {}

  /** region.analytics.read. Not in the public contract yet. */
  @Get()
  async getLiveSales(@CurrentActor() actor: Actor, @Param('regionId', Uuid) regionId: string) {
    return ok(await this.analytics.liveSales(actor, regionId));
  }
}
