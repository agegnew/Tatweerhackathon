import { Injectable } from '@nestjs/common';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { AccessService } from '../memberships/access.service';
import { AnalyticsReport, buildReport } from './analytics-report';
import { AnalyticsQueries } from './analytics.queries';
import type { ReportWindow } from './report-window';

/** Internal business and community reporting (BE-034, FE-039): authorization first, then one scoped read. */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly access: AccessService,
    private readonly queries: AnalyticsQueries,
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
}
