import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';
import type { ActivityRow, CustomerRow, ReportRows, SalesRow, StampRow } from './analytics-report';
import type { ReportWindow } from './report-window';

export type ReportScope = { kind: 'business'; businessId: string } | { kind: 'region'; regionId: string };

/**
 * Read-only aggregate projection for BE-034. Reporting is the one feature that reads across others: it only
 * SELECTs orders, refunds, stamps, reward_redemptions and campaign_participations (never writes them), like the
 * reconciliation report in core/ops. Every query is scoped through `businesses b` by the caller's business or
 * region ($1) and the window [$2, $3). Only aggregates leave this class: no customer ids or contacts.
 */
@Injectable()
export class AnalyticsQueries {
  constructor(private readonly db: Db) {}

  async load(scope: ReportScope, window: ReportWindow): Promise<ReportRows> {
    // `where` is one of two fixed literals, never request input; the scope id itself is the bound parameter $1.
    const where = scope.kind === 'business' ? 'b.id = $1' : 'b.region_id = $1';
    const params = [scope.kind === 'business' ? scope.businessId : scope.regionId, window.from, window.to];
    // One snapshot for the four reads, so an order completed mid-report cannot make sales and customers disagree.
    return this.db.transaction(
      async () => ({
        sales: await this.sales(where, params),
        customers: await this.customers(where, params),
        stamps: await this.stamps(where, params),
        activity: await this.activity(where, params),
      }),
      { isolation: 'REPEATABLE READ' },
    );
  }

  private sales(where: string, params: unknown[]): Promise<SalesRow[]> {
    return this.db.query<SalesRow>(
      `WITH scoped AS (
         SELECT o.id, o.channel, o.assurance, o.total_minor
           FROM orders o JOIN businesses b ON b.id = o.business_id
          WHERE ${where} AND o.status = 'COMPLETED' AND o.completed_at >= $2 AND o.completed_at < $3
       ), refunded AS (
         SELECT r.order_id, sum(r.amount_minor) AS amount
           FROM refunds r JOIN scoped s ON s.id = r.order_id
          WHERE r.status = 'SUCCEEDED' AND r.refund_scope = 'ORDER'
          GROUP BY r.order_id
       )
       SELECT s.channel, s.assurance,
              count(*)::int AS "completedOrders",
              sum(s.total_minor)::bigint AS "grossMinor",
              COALESCE(sum(rf.amount), 0)::bigint AS "refundedMinor",
              round(sum(s.total_minor)::numeric / count(*))::bigint AS "averageMinor",
              count(*) FILTER (WHERE s.total_minor > 0 AND COALESCE(rf.amount, 0) >= s.total_minor)::int AS "fullyRefunded"
         FROM scoped s LEFT JOIN refunded rf ON rf.order_id = s.id
        GROUP BY s.channel, s.assurance
        ORDER BY s.channel, s.assurance`,
      params,
    );
  }

  private customers(where: string, params: unknown[]): Promise<CustomerRow[]> {
    return this.db.query<CustomerRow>(
      `WITH scoped AS (
         SELECT o.business_id, o.customer_user_id,
                CASE WHEN o.assurance = 'SIMULATED' THEN 'SIMULATED' ELSE 'RECORDED' END AS evidence,
                (o.completed_at AT TIME ZONE r.timezone)::date AS local_day
           FROM orders o JOIN businesses b ON b.id = o.business_id JOIN regions r ON r.id = b.region_id
          WHERE ${where} AND o.status = 'COMPLETED' AND o.completed_at >= $2 AND o.completed_at < $3
       ), per_customer AS (
         SELECT evidence, customer_user_id, business_id, count(*) AS orders
           FROM scoped WHERE customer_user_id IS NOT NULL
          GROUP BY evidence, customer_user_id, business_id
       )
       SELECT e.evidence,
              (SELECT count(DISTINCT p.customer_user_id) FROM per_customer p WHERE p.evidence = e.evidence)::int AS "distinctCustomers",
              (SELECT count(DISTINCT p.customer_user_id) FROM per_customer p WHERE p.evidence = e.evidence AND p.orders >= 2)::int AS "returningCustomers",
              (SELECT count(DISTINCT s.local_day) FROM scoped s WHERE s.evidence = e.evidence)::int AS "sellingDays",
              (SELECT count(*) FROM scoped s WHERE s.evidence = e.evidence AND s.customer_user_id IS NULL)::int AS "guestOrders"
         FROM (SELECT DISTINCT evidence FROM scoped) e
        ORDER BY e.evidence`,
      params,
    );
  }

  private stamps(where: string, params: unknown[]): Promise<StampRow[]> {
    return this.db.query<StampRow>(
      `SELECT channel, assurance, awarded, reversed FROM (
         SELECT s.channel, s.assurance,
                count(*) FILTER (WHERE s.status = 'ACTIVE' AND s.awarded_at >= $2 AND s.awarded_at < $3)::int AS awarded,
                count(*) FILTER (WHERE s.status = 'REVERSED' AND s.reversed_at >= $2 AND s.reversed_at < $3)::int AS reversed
           FROM stamps s JOIN businesses b ON b.id = s.business_id
          WHERE ${where} AND ((s.awarded_at >= $2 AND s.awarded_at < $3) OR (s.reversed_at >= $2 AND s.reversed_at < $3))
          GROUP BY s.channel, s.assurance
       ) x
       WHERE awarded > 0 OR reversed > 0
       ORDER BY channel, assurance`,
      params,
    );
  }

  private activity(where: string, params: unknown[]): Promise<ActivityRow> {
    return this.db.one<ActivityRow>(
      `SELECT
         (SELECT count(*) FROM reward_redemptions rr JOIN businesses b ON b.id = rr.business_id
           WHERE ${where} AND rr.status = 'CONFIRMED' AND rr.confirmed_at >= $2 AND rr.confirmed_at < $3)::int AS "rewardsRedeemed",
         (SELECT count(*) FROM campaign_participations cp JOIN businesses b ON b.id = cp.business_id
           WHERE ${where} AND cp.status = 'ACCEPTED' AND cp.accepted_at >= $2 AND cp.accepted_at < $3)::int AS "campaignAcceptances"`,
      params,
    );
  }
}
