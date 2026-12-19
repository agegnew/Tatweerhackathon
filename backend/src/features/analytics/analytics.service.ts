import { Injectable } from '@nestjs/common';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { AccessService } from '../memberships/access.service';
import { AnalyticsReport, buildReport } from './analytics-report';
import { AnalyticsQueries } from './analytics.queries';
import { buildImpact, RegionalImpact } from './impact-report';
import { ImpactQueries } from './impact.queries';
import { LiveSales, LiveSalesQueries } from './live-sales.queries';
import type { ReportWindow } from './report-window';

/** Internal business and community reporting (BE-034, FE-039): authorization first, then one scoped read. */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly access: AccessService,
    private readonly queries: AnalyticsQueries,
    private readonly impact: ImpactQueries,
    private readonly live: LiveSalesQueries,
  ) {}

  /**
   * getMerchantReports: own business only; non-members 404, members without analytics.read 403.
   * The report aggregates every branch (the contract has no branch filter, and stamps, rewards and campaign terms are
   * business-wide), so a branch-restricted membership is refused rather than shown other branches' figures.
   */
  async merchantReport(actor: Actor, businessId: string, window: ReportWindow): Promise<AnalyticsReport> {
    const access = await this.access.requireBusiness(actor, businessId, 'analytics.read');
    if (!access.allBranches) {
      throw Errors.forbidden('Business reports cover every branch; a branch-restricted membership cannot read them');
    }
    return buildReport(window, await this.queries.load({ kind: 'business', businessId }, window));
  }

  /** getRegionalReports: region members with region.analytics.read; aggregates only, never customer contacts. */
  async regionalReport(actor: Actor, regionId: string, window: ReportWindow): Promise<AnalyticsReport> {
    await this.access.requireRegion(actor, regionId, 'region.analytics.read');
    return buildReport(window, await this.queries.load({ kind: 'region', regionId }, window));
  }

  /**
   * getRegionalImpact: the Impact page in one read (who took part, what they gained, the evidence behind it, a daily
   * series). Same permission and window rules as the regional report; aggregates only, never names or identifiers.
   */
  async regionalImpact(actor: Actor, regionId: string, window: ReportWindow): Promise<RegionalImpact> {
    await this.access.requireRegion(actor, regionId, 'region.analytics.read');
    const { row, days, timezone } = await this.impact.load(regionId, window);
    return buildImpact({ regionId, timezone, window }, row, days);
  }

  /** The live wall. Same permission as the regional report; shop names and places, never anything about a customer. */
  async liveSales(actor: Actor, regionId: string): Promise<LiveSales> {
    await this.access.requireRegion(actor, regionId, 'region.analytics.read');
    return this.live.load(regionId);
  }
}
