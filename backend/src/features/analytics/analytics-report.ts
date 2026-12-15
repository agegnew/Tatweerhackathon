import { METRIC_DEFINITIONS, MetricName, ReportWarningCode, WARNINGS, warningList } from './metric-definitions';
import type { ReportWindow } from './report-window';

export interface SalesRow {
  channel: string;
  assurance: string;
  completedOrders: number;
  grossMinor: number;
  refundedMinor: number;
  averageMinor: number;
  fullyRefunded: number;
}

export interface CustomerRow {
  evidence: 'RECORDED' | 'SIMULATED';
  distinctCustomers: number;
  returningCustomers: number;
  sellingDays: number;
  guestOrders: number;
}

export interface StampRow {
  channel: string;
  assurance: string;
  awarded: number;
  reversed: number;
}

export interface ActivityRow {
  rewardsRedeemed: number;
  campaignAcceptances: number;
}

export interface ReportRows {
  sales: SalesRow[];
  customers: CustomerRow[];
  stamps: StampRow[];
  activity: ActivityRow;
}

/** One AnalyticsReport metric (openapi components.schemas.AnalyticsReport). */
export interface Metric {
  name: MetricName;
  value: number;
  channel: string;
  assurance: string;
  denominator?: number;
  definition: string;
}

export interface AnalyticsReport {
  from: string;
  to: string;
  currency: 'AED';
  metrics: Metric[];
  warnings: string[];
  /** Stable code of each warning, same order as `warnings`. */
  warningCodes: ReportWarningCode[];
}

/** Pure: turns scoped aggregate rows into contract metrics. Rows never mix assurance classes. */
export function buildReport(window: ReportWindow, rows: ReportRows): AnalyticsReport {
  const metrics: Metric[] = [];
  const add = (name: MetricName, value: number, channel: string, assurance: string, denominator?: number) =>
    metrics.push({ name, value, channel, assurance, ...(denominator === undefined ? {} : { denominator }), definition: METRIC_DEFINITIONS[name] });

  for (const s of rows.sales) {
    add('completed_orders', s.completedOrders, s.channel, s.assurance);
    add('gross_sales_minor', s.grossMinor, s.channel, s.assurance);
    add('refunded_minor', s.refundedMinor, s.channel, s.assurance);
    add('net_sales_minor', s.grossMinor - s.refundedMinor, s.channel, s.assurance);
    add('average_order_value_minor', s.averageMinor, s.channel, s.assurance, s.completedOrders);
    add('fully_refunded_orders', s.fullyRefunded, s.channel, s.assurance, s.completedOrders);
  }
  for (const c of rows.customers) {
    add('distinct_customers', c.distinctCustomers, 'ALL', c.evidence);
    add('returning_customers', c.returningCustomers, 'ALL', c.evidence, c.distinctCustomers);
    add('selling_days', c.sellingDays, 'ALL', c.evidence);
  }
  for (const s of rows.stamps) {
    add('stamps_awarded', s.awarded, s.channel, s.assurance);
    add('stamps_reversed', s.reversed, s.channel, s.assurance);
  }
  add('rewards_redeemed', rows.activity.rewardsRedeemed, 'ALL', 'ALL');
  add('campaign_acceptances', rows.activity.campaignAcceptances, 'ALL', 'ALL');

  const notes = warningList<ReportWarningCode>();
  if (rows.sales.length === 0) notes.add('NO_SALES', WARNINGS.noSales);
  const simulated = rows.sales.some((s) => s.assurance === 'SIMULATED') || rows.stamps.some((s) => s.assurance === 'SIMULATED');
  if (simulated) notes.add('SIMULATED', WARNINGS.simulated);
  const guests = rows.customers.reduce((n, c) => n + c.guestOrders, 0);
  if (guests > 0) notes.add('UNCLAIMED_GUESTS', WARNINGS.unclaimedGuests(guests));

  return {
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    currency: 'AED',
    metrics,
    warnings: notes.warnings,
    warningCodes: notes.codes,
  };
}
