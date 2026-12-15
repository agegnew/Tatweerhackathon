/**
 * Every reported number carries its definition (AnalyticsReport.metrics[].definition) so a card can say exactly
 * what it counts. Money is AED fils. RECORDED = merchant-confirmed or provider-verified; SIMULATED (payment
 * simulator, demo wallet) is always reported separately and is never real sales.
 */
export const METRIC_DEFINITIONS = {
  completed_orders: 'Orders completed in the period (status COMPLETED, completion time inside the period). Cancelled and unfinished orders are excluded.',
  gross_sales_minor: 'Sum of the totals (merchandise, delivery and fees) of the completed orders, in AED fils, before refunds.',
  refunded_minor: 'Succeeded refunds against the same completed orders, in AED fils, whenever the refund was confirmed. Pending refunds are excluded.',
  net_sales_minor: 'gross_sales_minor minus refunded_minor for the same orders, in AED fils.',
  average_order_value_minor: 'gross_sales_minor divided by completed_orders (the denominator), rounded to whole fils.',
  fully_refunded_orders: 'Completed orders whose whole total was refunded. Denominator: completed_orders.',
  distinct_customers:
    'Signed-in customers with at least one completed order. Unclaimed guest purchases are not counted. RECORDED groups merchant-confirmed and provider-verified orders; SIMULATED is separate.',
  returning_customers: 'Signed-in customers with 2 or more completed orders at the same business in the period. Denominator: distinct_customers.',
  selling_days: 'Calendar days, in the region time zone, with at least one completed order.',
  stamps_awarded: 'Passport stamps awarded in the period that are still active (reversed stamps are excluded).',
  stamps_reversed: 'Passport stamps reversed in the period, for example after a full refund.',
  rewards_redeemed: 'Reward redemptions confirmed at the counter in the period.',
  campaign_acceptances: 'Community campaign terms accepted by a business in the period and not withdrawn.',
} as const;

export type MetricName = keyof typeof METRIC_DEFINITIONS;

export const WARNINGS = {
  noSales: 'No completed orders in this period.',
  simulated:
    'This period includes simulated activity (payment simulator or demo wallet). It is listed under assurance SIMULATED and is not real sales.',
  unclaimedGuests: (n: number) =>
    `${n} completed guest order(s) are not linked to a signed-in customer; they count in sales but not in customer metrics.`,
} as const;

/**
 * Stable codes of the report warnings (AnalyticsReport.warningCodes), one per English sentence in `warnings` and in
 * the same order, so a client can show its own copy (e.g. Arabic) and detect the empty period by NO_SALES without
 * matching English text. A code carries no numbers: translated UNCLAIMED_GUESTS copy is phrased without the count.
 */
export type ReportWarningCode = 'NO_SALES' | 'SIMULATED' | 'UNCLAIMED_GUESTS';

/** Collects warning sentences and their codes in lockstep. */
export function warningList<C extends string>(): { warnings: string[]; codes: C[]; add: (code: C, text: string) => void } {
  const warnings: string[] = [];
  const codes: C[] = [];
  return {
    warnings,
    codes,
    add: (code, text) => {
      codes.push(code);
      warnings.push(text);
    },
  };
}

/**
 * Definitions of the regional impact figures (getRegionalImpact), keyed by the dotted path of the field in
 * RegionalImpact. RECORDED = merchant-confirmed or provider-verified; SIMULATED (payment simulator, demo wallet,
 * Liwa Box) is never real sales. Money is AED fils. Windows are [from, to).
 */
export const IMPACT_DEFINITIONS: Record<string, string> = {
  includesDemoBusinesses: 'True if any verified or suspended business of the region is a synthetic demo business.',
  'who.verifiedBusinesses': 'Businesses of the region whose status is Verified now (a snapshot, not limited to the period).',
  'who.pendingBusinesses': 'Businesses waiting for a verification decision now (a snapshot).',
  'who.earningBusinesses': 'Distinct businesses with at least one completed RECORDED order in the period.',
  'who.simulatedEarningBusinesses': 'Distinct businesses with at least one completed SIMULATED order in the period.',
  'who.newlyEarningBusinesses': 'Businesses whose first-ever completed RECORDED order falls in the period.',
  'who.campaignBusinesses':
    'Distinct businesses with accepted terms in the version currently served by a published, paused or ended community campaign of the region (a snapshot).',
  'who.boxBusinesses': 'Distinct businesses with a (simulated) Liwa Box settlement statement created in the period.',
  'who.largestBusinessShareBp':
    "The largest single business's share of RECORDED net sales, in basis points (10000 = 100%); null when net sales are zero. No business is named.",
  'gains.recorded.completedOrders': 'Completed RECORDED orders in the period (completion time inside the period).',
  'gains.recorded.grossMinor': 'Sum of the totals of the completed RECORDED orders, before refunds.',
  'gains.recorded.refundedMinor': 'Succeeded order refunds against the same orders, whenever the refund was confirmed.',
  'gains.recorded.netMinor': 'Gross minus refunded for the same orders. Equals the RECORDED net_sales_minor of the regional report.',
  'gains.recorded.inStoreNetMinor': 'Net sales of completed RECORDED in-store orders.',
  'gains.recorded.onlineNetMinor': 'Net sales of completed RECORDED online orders.',
  'gains.recorded.averageNetPerEarningBusinessMinor': 'RECORDED net sales divided by earning businesses, rounded down; null when no business earned.',
  'gains.simulated':
    'The same order figures for SIMULATED orders (payment simulator, demo wallet, Liwa Box). Never real sales.',
  'gains.liwaBox.boxesSold': 'Paid Liwa Boxes (simulated) in the period. A box is recorded only once it is paid.',
  'gains.liwaBox.boxSalesMinor': 'Sum of what box buyers paid for those boxes (simulated).',
  'gains.liwaBox.merchantPayoutsAgreedMinor':
    "Merchants' agreed payouts on box settlement statements created in the period, after refund adjustments (simulated).",
  'gains.liwaBox.merchantPayoutsReleasedMinor': 'Simulated payout releases recorded in the period.',
  'gains.liwaBox.sponsorCommittedMinor': "Simulated sponsor funding committed in the period to the region's campaigns.",
  'gains.liwaBox.sponsorUsedMinor': 'Sponsor contribution consumed by boxes paid in the period (simulated).',
  'gains.rewardsRedeemed': 'Reward redemptions confirmed at the counter in the period.',
  'proof.customers': 'Signed-in customers with a completed RECORDED order in the period. Unclaimed guest purchases are not counted.',
  'proof.customerOrders': 'Completed RECORDED orders with a signed-in customer (the denominator of repeatOrders).',
  'proof.repeatOrders':
    'Of those orders, the ones where the same customer had an earlier completed RECORDED order at the same business (any time before). First purchases are excluded.',
  'proof.multiBusinessCustomers': 'Customers whose completed RECORDED orders in the period are at 2 or more different businesses.',
  'proof.continuedOnlineOrders':
    'Completed online orders in the period by a customer who had an earlier completed in-store order at the same business: the relationship continued after the visit. Split by the online order evidence.',
  'proof.guestOrders': 'Completed orders (any evidence) with no signed-in customer. They count in sales but not in customer figures.',
  'proof.passportsStarted': "Passports created in the period in the region's passport programme.",
  'proof.stampCollectors': "Distinct visitors with at least one active stamp awarded in the period at the region's businesses.",
  'proof.stampsAwarded': 'Active stamps awarded in the period, split RECORDED and SIMULATED by stamp evidence. Reversed stamps are excluded.',
  'proof.reviewsPublished': 'Reviews created in the period that are published now.',
  'proof.averageRating': 'Mean rating (1 decimal) of those reviews; null when there are none.',
  'proof.followsAdded': 'Follows created in the period that still exist. Following is not marketing consent.',
  'proof.marketingOptIns':
    'Marketing consents granted now whose last change is in the period: for a business of the region, or for the region itself.',
  'proof.eventsPublished': 'Region events published in the period (published or ended, not hidden by moderation).',
  'proof.postsPublished': 'Live Liwa posts published in the period (published or expired, not hidden by moderation).',
  days: 'One row per local calendar day of the period (region time zone, including days without sales): RECORDED and SIMULATED completed orders and net sales, and distinct earning businesses (RECORDED).',
};

export const IMPACT_WARNINGS = {
  demoBusinesses: 'Includes synthetic demo businesses. These are not real merchants or real sales.',
  smallNumbers: 'Small numbers: read these figures as directional evidence, not a measured economic effect.',
} as const;

/**
 * Stable codes of the impact warnings (RegionalImpact.warningCodes), in the same order as `warnings`. The count of
 * UNCLAIMED_GUESTS is proof.guestOrders.
 */
export type ImpactWarningCode = 'DEMO_BUSINESSES' | 'SIMULATED' | 'UNCLAIMED_GUESTS' | 'SMALL_NUMBERS' | 'NO_SALES';
