import { buildReport, Metric, ReportRows, SalesRow } from './analytics-report';
import { METRIC_DEFINITIONS, WARNINGS } from './metric-definitions';

const window = { from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-08T00:00:00Z') };
const empty: ReportRows = { sales: [], customers: [], stamps: [], activity: { rewardsRedeemed: 0, campaignAcceptances: 0 } };
const sale = (over: Partial<SalesRow> = {}): SalesRow => ({
  channel: 'IN_STORE',
  assurance: 'MERCHANT_CONFIRMED',
  completedOrders: 3,
  grossMinor: 18000,
  refundedMinor: 4500,
  averageMinor: 6000,
  fullyRefunded: 0,
  ...over,
});
const find = (metrics: Metric[], name: string, channel: string, assurance: string) => {
  const m = metrics.find((x) => x.name === name && x.channel === channel && x.assurance === assurance);
  if (!m) throw new Error(`missing ${name}/${channel}/${assurance}`);
  return m;
};

describe('buildReport (BE-034)', () => {
  it('returns the contract envelope and an explicit empty state', () => {
    expect(buildReport(window, empty)).toEqual({
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-08T00:00:00.000Z',
      currency: 'AED',
      metrics: [
        { name: 'rewards_redeemed', value: 0, channel: 'ALL', assurance: 'ALL', definition: METRIC_DEFINITIONS.rewards_redeemed },
        { name: 'campaign_acceptances', value: 0, channel: 'ALL', assurance: 'ALL', definition: METRIC_DEFINITIONS.campaign_acceptances },
      ],
      warnings: [WARNINGS.noSales],
      warningCodes: ['NO_SALES'],
    });
  });

  it('derives net sales and carries denominators only on ratio metrics', () => {
    const r = buildReport(window, { ...empty, sales: [sale()] });
    expect(find(r.metrics, 'net_sales_minor', 'IN_STORE', 'MERCHANT_CONFIRMED').value).toBe(13500);
    expect(find(r.metrics, 'average_order_value_minor', 'IN_STORE', 'MERCHANT_CONFIRMED')).toMatchObject({ value: 6000, denominator: 3 });
    expect(find(r.metrics, 'fully_refunded_orders', 'IN_STORE', 'MERCHANT_CONFIRMED')).toMatchObject({ value: 0, denominator: 3 });
    expect(find(r.metrics, 'gross_sales_minor', 'IN_STORE', 'MERCHANT_CONFIRMED').denominator).toBeUndefined();
    expect(r.warnings).toEqual([]);
    expect(r.warningCodes).toEqual([]);
  });

  it('never merges simulated activity into recorded rows, and says so', () => {
    const r = buildReport(window, {
      ...empty,
      sales: [sale({ grossMinor: 9000 }), sale({ assurance: 'SIMULATED', completedOrders: 1, grossMinor: 4500, refundedMinor: 0, averageMinor: 4500 })],
    });
    const gross = r.metrics.filter((m) => m.name === 'gross_sales_minor').map((m) => [m.assurance, m.value]);
    expect(gross).toEqual([
      ['MERCHANT_CONFIRMED', 9000],
      ['SIMULATED', 4500],
    ]);
    expect(r.warnings).toContain(WARNINGS.simulated);
    expect(r.warningCodes).toEqual(['SIMULATED']);
  });

  it('reports a zero denominator as zero and warns about unclaimed guest orders', () => {
    const r = buildReport(window, {
      ...empty,
      customers: [{ evidence: 'RECORDED', distinctCustomers: 0, returningCustomers: 0, sellingDays: 1, guestOrders: 2 }],
    });
    expect(find(r.metrics, 'returning_customers', 'ALL', 'RECORDED')).toMatchObject({ value: 0, denominator: 0 });
    expect(r.warnings).toContain(WARNINGS.unclaimedGuests(2));
    expect(r.warningCodes).toEqual(['NO_SALES', 'UNCLAIMED_GUESTS']);
    expect(r.warnings).toEqual([WARNINGS.noSales, WARNINGS.unclaimedGuests(2)]);
  });

  it('uses no impact-score or charity wording anywhere', () => {
    const r = buildReport(window, {
      sales: [sale()],
      customers: [{ evidence: 'RECORDED', distinctCustomers: 2, returningCustomers: 1, sellingDays: 1, guestOrders: 1 }],
      stamps: [{ channel: 'IN_STORE', assurance: 'SIMULATED', awarded: 1, reversed: 0 }],
      activity: { rewardsRedeemed: 1, campaignAcceptances: 1 },
    });
    const text = JSON.stringify(r).toLowerCase();
    for (const word of ['impact', 'donat', 'charit', 'score']) expect(text).not.toContain(word);
  });
});
