import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';
import type { ImpactDayRow, ImpactRow } from './impact-report';
import type { ReportWindow } from './report-window';

/**
 * One flat row of regional impact aggregates for [$2, $3) in region $1. Definitions: IMPACT_DEFINITIONS.
 * RECORDED = merchant-confirmed or provider-verified orders; SIMULATED (payment simulator, demo wallet, Liwa Box) is
 * always counted apart. Order refunds count as in BE-034: succeeded ORDER-scope refunds of the same order.
 */
const IMPACT_SQL = `
WITH done AS (
  SELECT o.id, o.business_id, o.customer_user_id, o.channel, o.total_minor, o.completed_at,
         CASE WHEN o.assurance = 'SIMULATED' THEN 'SIMULATED' ELSE 'RECORDED' END AS evidence,
         COALESCE(rf.amount, 0) AS refunded_minor
    FROM orders o
    JOIN businesses b ON b.id = o.business_id
    LEFT JOIN (SELECT r.order_id, sum(r.amount_minor) AS amount FROM refunds r
                WHERE r.status = 'SUCCEEDED' AND r.refund_scope = 'ORDER' GROUP BY r.order_id) rf ON rf.order_id = o.id
   WHERE b.region_id = $1 AND o.status = 'COMPLETED' AND o.completed_at >= $2 AND o.completed_at < $3
), per_biz AS (
  SELECT business_id, sum(total_minor - refunded_minor) AS net_minor FROM done WHERE evidence = 'RECORDED' GROUP BY business_id
), first_sale AS (
  SELECT o.business_id, min(o.completed_at) AS first_at
    FROM orders o JOIN businesses b ON b.id = o.business_id
   WHERE b.region_id = $1 AND o.status = 'COMPLETED' AND o.assurance <> 'SIMULATED'
   GROUP BY o.business_id
)
SELECT
  (SELECT count(*) FROM businesses WHERE region_id = $1 AND status = 'VERIFIED')::int AS "verifiedBusinesses",
  (SELECT count(*) FROM businesses WHERE region_id = $1 AND status = 'PENDING_REVIEW')::int AS "pendingBusinesses",
  (SELECT COALESCE(bool_or(is_demo), false) FROM businesses WHERE region_id = $1 AND status IN ('VERIFIED','SUSPENDED')) AS "includesDemoBusinesses",
  (SELECT count(DISTINCT business_id) FROM done WHERE evidence = 'RECORDED')::int AS "earningBusinesses",
  (SELECT count(DISTINCT business_id) FROM done WHERE evidence = 'SIMULATED')::int AS "simulatedEarningBusinesses",
  (SELECT count(*) FROM first_sale WHERE first_at >= $2 AND first_at < $3)::int AS "newlyEarningBusinesses",
  (SELECT CASE WHEN sum(net_minor) > 0 THEN round(10000.0 * max(net_minor) / sum(net_minor)) END FROM per_biz)::int AS "largestBusinessShareBp",
  (SELECT count(DISTINCT cp.business_id) FROM campaign_participations cp
     JOIN campaigns c ON c.published_version_id = cp.campaign_version_id
    WHERE c.region_id = $1 AND c.status IN ('PUBLISHED','PAUSED','ENDED') AND cp.status = 'ACCEPTED')::int AS "campaignBusinesses",
  (SELECT count(*) FROM done WHERE evidence = 'RECORDED')::int AS "recordedCompletedOrders",
  (SELECT COALESCE(sum(total_minor), 0) FROM done WHERE evidence = 'RECORDED')::bigint AS "recordedGrossMinor",
  (SELECT COALESCE(sum(refunded_minor), 0) FROM done WHERE evidence = 'RECORDED')::bigint AS "recordedRefundedMinor",
  (SELECT count(*) FROM done WHERE evidence = 'SIMULATED')::int AS "simulatedCompletedOrders",
  (SELECT COALESCE(sum(total_minor), 0) FROM done WHERE evidence = 'SIMULATED')::bigint AS "simulatedGrossMinor",
  (SELECT COALESCE(sum(refunded_minor), 0) FROM done WHERE evidence = 'SIMULATED')::bigint AS "simulatedRefundedMinor",
  (SELECT COALESCE(sum(total_minor - refunded_minor) FILTER (WHERE channel = 'IN_STORE'), 0) FROM done WHERE evidence = 'RECORDED')::bigint AS "recordedInStoreNetMinor",
  (SELECT COALESCE(sum(total_minor - refunded_minor) FILTER (WHERE channel = 'ONLINE'), 0) FROM done WHERE evidence = 'RECORDED')::bigint AS "recordedOnlineNetMinor",
  (SELECT count(*) FROM done WHERE customer_user_id IS NULL)::int AS "guestOrders",
  (SELECT count(DISTINCT customer_user_id) FROM done WHERE evidence = 'RECORDED')::int AS "customers",
  (SELECT count(*) FROM (SELECT customer_user_id FROM done WHERE evidence = 'RECORDED' AND customer_user_id IS NOT NULL
                          GROUP BY customer_user_id HAVING count(DISTINCT business_id) >= 2) x)::int AS "multiBusinessCustomers",
  (SELECT count(*) FROM done WHERE evidence = 'RECORDED' AND customer_user_id IS NOT NULL)::int AS "customerOrders",
  (SELECT count(*) FROM done d WHERE d.evidence = 'RECORDED' AND d.customer_user_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM orders e WHERE e.business_id = d.business_id AND e.customer_user_id = d.customer_user_id
         AND e.status = 'COMPLETED' AND e.assurance <> 'SIMULATED' AND (e.completed_at, e.id) < (d.completed_at, d.id)))::int AS "repeatOrders",
  (SELECT count(*) FILTER (WHERE d.evidence = 'RECORDED') FROM done d WHERE d.channel = 'ONLINE' AND d.customer_user_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM orders e WHERE e.business_id = d.business_id AND e.customer_user_id = d.customer_user_id
         AND e.status = 'COMPLETED' AND e.channel = 'IN_STORE' AND e.completed_at < d.completed_at))::int AS "continuedOnlineRecorded",
  (SELECT count(*) FILTER (WHERE d.evidence = 'SIMULATED') FROM done d WHERE d.channel = 'ONLINE' AND d.customer_user_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM orders e WHERE e.business_id = d.business_id AND e.customer_user_id = d.customer_user_id
         AND e.status = 'COMPLETED' AND e.channel = 'IN_STORE' AND e.completed_at < d.completed_at))::int AS "continuedOnlineSimulated",
  (SELECT count(*) FROM passports ps JOIN passport_programs pp ON pp.id = ps.program_id
    WHERE pp.region_id = $1 AND ps.created_at >= $2 AND ps.created_at < $3)::int AS "passportsStarted",
  (SELECT count(DISTINCT s.user_id) FROM stamps s JOIN businesses b ON b.id = s.business_id
    WHERE b.region_id = $1 AND s.status = 'ACTIVE' AND s.awarded_at >= $2 AND s.awarded_at < $3)::int AS "stampCollectors",
  (SELECT count(*) FROM stamps s JOIN businesses b ON b.id = s.business_id
    WHERE b.region_id = $1 AND s.status = 'ACTIVE' AND s.assurance <> 'SIMULATED' AND s.awarded_at >= $2 AND s.awarded_at < $3)::int AS "recordedStampsAwarded",
  (SELECT count(*) FROM stamps s JOIN businesses b ON b.id = s.business_id
    WHERE b.region_id = $1 AND s.status = 'ACTIVE' AND s.assurance = 'SIMULATED' AND s.awarded_at >= $2 AND s.awarded_at < $3)::int AS "simulatedStampsAwarded",
  (SELECT count(*) FROM reward_redemptions rr JOIN businesses b ON b.id = rr.business_id
    WHERE b.region_id = $1 AND rr.status = 'CONFIRMED' AND rr.confirmed_at >= $2 AND rr.confirmed_at < $3)::int AS "rewardsRedeemed",
  (SELECT count(*) FROM follows f JOIN businesses b ON b.id = f.business_id
    WHERE b.region_id = $1 AND f.created_at >= $2 AND f.created_at < $3)::int AS "followsAdded",
  (SELECT count(*) FROM communication_consents cc LEFT JOIN businesses b ON b.id = cc.business_id
    WHERE cc.granted AND cc.changed_at >= $2 AND cc.changed_at < $3
      AND ((cc.purpose = 'MERCHANT_MARKETING' AND b.region_id = $1) OR (cc.purpose = 'REGION_MARKETING' AND cc.region_id = $1)))::int AS "marketingOptIns",
  (SELECT count(*) FROM reviews rv JOIN businesses b ON b.id = rv.business_id
    WHERE b.region_id = $1 AND rv.status = 'PUBLISHED' AND rv.created_at >= $2 AND rv.created_at < $3)::int AS "reviewsPublished",
  (SELECT round(avg(rv.rating)::numeric, 1) FROM reviews rv JOIN businesses b ON b.id = rv.business_id
    WHERE b.region_id = $1 AND rv.status = 'PUBLISHED' AND rv.created_at >= $2 AND rv.created_at < $3)::float8 AS "averageRating",
  (SELECT count(*) FROM events e WHERE e.region_id = $1 AND e.status IN ('PUBLISHED','ENDED') AND NOT e.moderation_hidden
      AND e.published_at >= $2 AND e.published_at < $3)::int AS "eventsPublished",
  (SELECT count(*) FROM posts p WHERE p.region_id = $1 AND p.status IN ('PUBLISHED','EXPIRED') AND NOT p.moderation_hidden
      AND p.published_at >= $2 AND p.published_at < $3)::int AS "postsPublished",
  (SELECT count(*) FROM order_groups og WHERE og.region_id = $1 AND og.created_at >= $2 AND og.created_at < $3)::int AS "boxesSold",
  (SELECT COALESCE(sum(og.total_minor), 0) FROM order_groups og WHERE og.region_id = $1 AND og.created_at >= $2 AND og.created_at < $3)::bigint AS "boxSalesMinor",
  (SELECT COALESCE(sum(og.subsidy_minor), 0) FROM order_groups og WHERE og.region_id = $1 AND og.created_at >= $2 AND og.created_at < $3)::bigint AS "sponsorUsedMinor",
  (SELECT COALESCE(sum(sa.amount_minor + COALESCE(adj.delta, 0)), 0) FROM settlement_allocations sa
     LEFT JOIN (SELECT settlement_allocation_id, sum(delta_minor) AS delta FROM settlement_adjustments GROUP BY 1) adj ON adj.settlement_allocation_id = sa.id
    WHERE sa.region_id = $1 AND sa.created_at >= $2 AND sa.created_at < $3)::bigint AS "merchantPayoutsAgreedMinor",
  (SELECT count(DISTINCT sa.business_id) FROM settlement_allocations sa
    WHERE sa.region_id = $1 AND sa.created_at >= $2 AND sa.created_at < $3)::int AS "boxBusinesses",
  (SELECT COALESCE(sum(sa.released_minor), 0) FROM settlement_allocations sa
    WHERE sa.region_id = $1 AND sa.released_at >= $2 AND sa.released_at < $3)::bigint AS "merchantPayoutsReleasedMinor",
  (SELECT COALESCE(sum(cf.committed_minor), 0) FROM campaign_funding cf
     JOIN campaign_versions cv ON cv.id = cf.campaign_version_id JOIN campaigns c ON c.id = cv.campaign_id
    WHERE c.region_id = $1 AND cf.created_at >= $2 AND cf.created_at < $3)::bigint AS "sponsorCommittedMinor"`;

/** One row per local calendar day of the window (region time zone), gap-filled; at most 367 rows. */
const DAYS_SQL = `
WITH r AS (SELECT timezone FROM regions WHERE id = $1),
days AS (
  SELECT d::date AS day
    FROM r, generate_series(($2::timestamptz AT TIME ZONE r.timezone)::date,
                            (($3::timestamptz - interval '1 microsecond') AT TIME ZONE r.timezone)::date, interval '1 day') d
),
done AS (
  SELECT (o.completed_at AT TIME ZONE r.timezone)::date AS day, o.business_id,
         o.assurance = 'SIMULATED' AS simulated, o.total_minor - COALESCE(rf.amount, 0) AS net_minor
    FROM orders o JOIN businesses b ON b.id = o.business_id CROSS JOIN r
    LEFT JOIN (SELECT order_id, sum(amount_minor) AS amount FROM refunds WHERE status = 'SUCCEEDED' AND refund_scope = 'ORDER' GROUP BY order_id) rf ON rf.order_id = o.id
   WHERE b.region_id = $1 AND o.status = 'COMPLETED' AND o.completed_at >= $2 AND o.completed_at < $3
)
SELECT to_char(days.day, 'YYYY-MM-DD') AS "date",
       count(done.*) FILTER (WHERE NOT done.simulated)::int AS "recordedOrders",
       COALESCE(sum(done.net_minor) FILTER (WHERE NOT done.simulated), 0)::bigint AS "recordedNetMinor",
       count(done.*) FILTER (WHERE done.simulated)::int AS "simulatedOrders",
       COALESCE(sum(done.net_minor) FILTER (WHERE done.simulated), 0)::bigint AS "simulatedNetMinor",
       count(DISTINCT done.business_id) FILTER (WHERE NOT done.simulated)::int AS "earningBusinesses"
  FROM days LEFT JOIN done ON done.day = days.day
 GROUP BY days.day ORDER BY days.day`;

/**
 * Read-only regional impact projection (admin Impact page). Like AnalyticsQueries it only SELECTs other features'
 * tables (orders, refunds, stamps, passports, reviews, follows, consents, events, posts, campaigns, Liwa Box groups and
 * settlements) and never writes them. Only counts and sums leave this class: no business, customer or owner identifiers.
 */
@Injectable()
export class ImpactQueries {
  constructor(private readonly db: Db) {}

  async load(regionId: string, window: ReportWindow): Promise<{ row: ImpactRow; days: ImpactDayRow[]; timezone: string }> {
    const params = [regionId, window.from, window.to];
    // One snapshot, so the totals, the daily series and the snapshot counts describe the same moment.
    return this.db.transaction(
      async () => {
        const region = await this.db.one<{ timezone: string }>(`SELECT timezone FROM regions WHERE id = $1`, [regionId]);
        const row = await this.db.one<ImpactRow>(IMPACT_SQL, params);
        const days = await this.db.query<ImpactDayRow>(DAYS_SQL, params);
        return { row, days, timezone: region.timezone };
      },
      { isolation: 'REPEATABLE READ' },
    );
  }
}
