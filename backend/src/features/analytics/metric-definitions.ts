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
