// Merchant report summary (biz-money §3.4, owned by biz-money). One pure function turns the flat metric rows of
// GET /v1/businesses/{b}/reports into the figures the business app shows (Reports page, Home "Today's sales").
//
// The one rule that matters: SIMULATED rows (payment simulator, demo wallet, Liwa Box) are NEVER added to real
// rows. Real = MERCHANT_CONFIRMED + PROVIDER_VERIFIED (disjoint sets of orders, so summing them is exact). Customers
// are never summed across RECORDED and SIMULATED (the same person can be in both). A missing row means 0. The average
// order value always comes from its own server row, never recomputed here.

/** The parts of an AnalyticsReport this module reads (structural, so it does not depend on the API client). */
export interface ReportMetricLike {
  name: string;
  value: number;
  channel: string;
  assurance: string;
  denominator?: number;
  definition?: string;
}

export interface ReportLike {
  metrics: readonly ReportMetricLike[];
  warnings?: readonly string[];
  warningCodes?: readonly string[];
}

export type ReportWarningCode = 'NO_SALES' | 'SIMULATED' | 'UNCLAIMED_GUESTS';

/** One side (real or simulated) of the headline figures. Money in integer fils. */
export interface ReportSide {
  ordersCount: number;
  grossMinor: number;
  refundedMinor: number;
  netSalesMinor: number;
  fullyRefunded: number;
  /** Signed-in customers with a completed order (0 when the row is missing). */
  customers: number;
  /** Returning customers and their denominator (null when the row is missing). */
  returning: { value: number; denominator: number } | null;
  sellingDays: number;
  stampsAwarded: number;
  stampsReversed: number;
}

/** One row of the sales breakdown table: an order channel × a payment assurance, exactly as the server grouped it. */
export interface SalesRow {
  key: string;
  channel: string;
  assurance: string;
  simulated: boolean;
  orders: number;
  grossMinor: number;
  refundedMinor: number;
  netMinor: number;
  /** The server's average for this row; null when the row has no completed orders. */
  averageMinor: number | null;
  fullyRefunded: number;
}

/** Stamps per stamp channel (IN_STORE, ONLINE, BOX, VISIT, EXPERIENCE), real and simulated kept apart. */
export interface StampRow {
  channel: string;
  awarded: number;
  reversed: number;
  simulatedAwarded: number;
  simulatedReversed: number;
}

export interface ReportSummary {
  recorded: ReportSide;
  simulated: ReportSide;
  /** True when any SIMULATED row exists (sales, customers or stamps). */
  hasSimulated: boolean;
  activity: { rewardsRedeemed: number; campaignAcceptances: number };
  salesRows: SalesRow[];
  stampRows: StampRow[];
  /** At least one completed_orders row (real or simulated). */
  hasSales: boolean;
  /** The server said the period has no completed orders (NO_SALES), or there is no completed_orders row at all. */
  noSales: boolean;
  /** Warning codes, from `warningCodes` or (older servers) from the English sentences. */
  warningCodes: ReportWarningCode[];
}

const REAL = new Set(['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED']);
const SALES_METRICS = new Set([
  'completed_orders',
  'gross_sales_minor',
  'refunded_minor',
  'net_sales_minor',
  'average_order_value_minor',
  'fully_refunded_orders',
]);
const ORDER_CHANNELS = ['IN_STORE', 'ONLINE', 'BOX'];
const ASSURANCE_ORDER = ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'];
const STAMP_CHANNELS = ['IN_STORE', 'ONLINE', 'BOX', 'VISIT', 'EXPERIENCE'];

const isReal = (m: ReportMetricLike) => REAL.has(m.assurance);
const isSimulated = (m: ReportMetricLike) => m.assurance === 'SIMULATED';
// Stamp rows carry the stamp's own evidence; anything that is not simulated is real.
const isRealStamp = (m: ReportMetricLike) => m.assurance !== 'SIMULATED';

function rank(list: readonly string[], value: string): number {
  const i = list.indexOf(value);
  return i === -1 ? list.length : i;
}

/** Warning codes of a report: the server's `warningCodes`, or a prefix match on the English `warnings`. */
export function reportWarningCodes(report: Pick<ReportLike, 'warnings' | 'warningCodes'>): ReportWarningCode[] {
  const known = new Set<string>(['NO_SALES', 'SIMULATED', 'UNCLAIMED_GUESTS']);
  if (Array.isArray(report.warningCodes)) return report.warningCodes.filter((c): c is ReportWarningCode => known.has(c));
  const out: ReportWarningCode[] = [];
  for (const w of report.warnings ?? []) {
    if (/^No completed orders/i.test(w)) out.push('NO_SALES');
    else if (/^This period includes simulated/i.test(w)) out.push('SIMULATED');
    else if (/^\d+ completed guest order/i.test(w)) out.push('UNCLAIMED_GUESTS');
  }
  return out;
}

export function summarizeReport(report: ReportLike): ReportSummary {
  const metrics = report.metrics ?? [];
  const sum = (name: string, ok: (m: ReportMetricLike) => boolean) =>
    metrics.filter((m) => m.name === name && ok(m)).reduce((s, m) => s + (Number.isFinite(m.value) ? m.value : 0), 0);
  const one = (name: string, assurance: string) => metrics.find((m) => m.name === name && m.assurance === assurance);

  const side = (orderOk: (m: ReportMetricLike) => boolean, customerAssurance: 'RECORDED' | 'SIMULATED', stampOk: (m: ReportMetricLike) => boolean): ReportSide => {
    const returning = one('returning_customers', customerAssurance);
    return {
      ordersCount: sum('completed_orders', orderOk),
      grossMinor: sum('gross_sales_minor', orderOk),
      refundedMinor: sum('refunded_minor', orderOk),
      netSalesMinor: sum('net_sales_minor', orderOk),
      fullyRefunded: sum('fully_refunded_orders', orderOk),
      customers: one('distinct_customers', customerAssurance)?.value ?? 0,
      returning: returning ? { value: returning.value, denominator: returning.denominator ?? 0 } : null,
      sellingDays: one('selling_days', customerAssurance)?.value ?? 0,
      stampsAwarded: sum('stamps_awarded', stampOk),
      stampsReversed: sum('stamps_reversed', stampOk),
    };
  };

  const recorded = side(isReal, 'RECORDED', isRealStamp);
  const simulated = side(isSimulated, 'SIMULATED', isSimulated);

  // Sales breakdown: one row per channel × assurance, as the server grouped them.
  const rows = new Map<string, SalesRow>();
  for (const m of metrics) {
    if (!SALES_METRICS.has(m.name)) continue;
    const key = `${m.channel}|${m.assurance}`;
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        channel: m.channel,
        assurance: m.assurance,
        simulated: m.assurance === 'SIMULATED',
        orders: 0,
        grossMinor: 0,
        refundedMinor: 0,
        netMinor: 0,
        averageMinor: null,
        fullyRefunded: 0,
      };
      rows.set(key, row);
    }
    if (m.name === 'completed_orders') row.orders += m.value;
    else if (m.name === 'gross_sales_minor') row.grossMinor += m.value;
    else if (m.name === 'refunded_minor') row.refundedMinor += m.value;
    else if (m.name === 'net_sales_minor') row.netMinor += m.value;
    else if (m.name === 'fully_refunded_orders') row.fullyRefunded += m.value;
    else if (m.name === 'average_order_value_minor') row.averageMinor = (m.denominator ?? 0) > 0 ? m.value : null;
  }
  const salesRows = [...rows.values()]
    .map((r) => (r.orders > 0 ? r : { ...r, averageMinor: null }))
    .sort((a, b) => rank(ORDER_CHANNELS, a.channel) - rank(ORDER_CHANNELS, b.channel) || rank(ASSURANCE_ORDER, a.assurance) - rank(ASSURANCE_ORDER, b.assurance));

  // Stamps per channel, real and simulated apart.
  const stamps = new Map<string, StampRow>();
  for (const m of metrics) {
    if (m.name !== 'stamps_awarded' && m.name !== 'stamps_reversed') continue;
    let row = stamps.get(m.channel);
    if (!row) {
      row = { channel: m.channel, awarded: 0, reversed: 0, simulatedAwarded: 0, simulatedReversed: 0 };
      stamps.set(m.channel, row);
    }
    const sim = m.assurance === 'SIMULATED';
    if (m.name === 'stamps_awarded') {
      if (sim) row.simulatedAwarded += m.value;
      else row.awarded += m.value;
    } else if (sim) row.simulatedReversed += m.value;
    else row.reversed += m.value;
  }
  const stampRows = [...stamps.values()].sort((a, b) => rank(STAMP_CHANNELS, a.channel) - rank(STAMP_CHANNELS, b.channel));

  const warningCodes = reportWarningCodes(report);
  const hasSales = metrics.some((m) => m.name === 'completed_orders');
  return {
    recorded,
    simulated,
    hasSimulated: metrics.some(isSimulated),
    activity: {
      rewardsRedeemed: one('rewards_redeemed', 'ALL')?.value ?? 0,
      campaignAcceptances: one('campaign_acceptances', 'ALL')?.value ?? 0,
    },
    salesRows,
    stampRows,
    hasSales,
    noSales: warningCodes.includes('NO_SALES') || !hasSales,
    warningCodes,
  };
}
