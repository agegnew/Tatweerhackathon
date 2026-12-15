import { describe, expect, it } from 'vitest';
import { reportWarningCodes, summarizeReport, type ReportMetricLike } from './report';

const m = (name: string, value: number, channel: string, assurance: string, denominator?: number): ReportMetricLike => ({
  name,
  value,
  channel,
  assurance,
  ...(denominator === undefined ? {} : { denominator }),
  definition: '',
});

// Owner1 (Demo Palm Pantry), 2026: the FE-039 fixture check (biz-money §3.4).
const OWNER1_2026 = {
  metrics: [
    m('completed_orders', 7, 'IN_STORE', 'MERCHANT_CONFIRMED'),
    m('gross_sales_minor', 24500, 'IN_STORE', 'MERCHANT_CONFIRMED'),
    m('refunded_minor', 3500, 'IN_STORE', 'MERCHANT_CONFIRMED'),
    m('net_sales_minor', 21000, 'IN_STORE', 'MERCHANT_CONFIRMED'),
    m('average_order_value_minor', 3500, 'IN_STORE', 'MERCHANT_CONFIRMED', 7),
    m('fully_refunded_orders', 0, 'IN_STORE', 'MERCHANT_CONFIRMED', 7),
    m('completed_orders', 2, 'IN_STORE', 'SIMULATED'),
    m('gross_sales_minor', 12500, 'IN_STORE', 'SIMULATED'),
    m('refunded_minor', 6000, 'IN_STORE', 'SIMULATED'),
    m('net_sales_minor', 6500, 'IN_STORE', 'SIMULATED'),
    m('average_order_value_minor', 6250, 'IN_STORE', 'SIMULATED', 2),
    m('fully_refunded_orders', 0, 'IN_STORE', 'SIMULATED', 2),
    m('distinct_customers', 3, 'ALL', 'RECORDED'),
    m('returning_customers', 1, 'ALL', 'RECORDED', 3),
    m('selling_days', 2, 'ALL', 'RECORDED'),
    m('distinct_customers', 1, 'ALL', 'SIMULATED'),
    m('returning_customers', 0, 'ALL', 'SIMULATED', 1),
    m('selling_days', 1, 'ALL', 'SIMULATED'),
    m('stamps_awarded', 6, 'IN_STORE', 'MERCHANT_CONFIRMED'),
    m('stamps_reversed', 0, 'IN_STORE', 'MERCHANT_CONFIRMED'),
    m('stamps_awarded', 2, 'IN_STORE', 'SIMULATED'),
    m('stamps_reversed', 0, 'IN_STORE', 'SIMULATED'),
    m('stamps_awarded', 2, 'VISIT', 'MERCHANT_CONFIRMED'),
    m('stamps_reversed', 0, 'VISIT', 'MERCHANT_CONFIRMED'),
    m('stamps_awarded', 1, 'EXPERIENCE', 'MERCHANT_CONFIRMED'),
    m('stamps_reversed', 0, 'EXPERIENCE', 'MERCHANT_CONFIRMED'),
    m('rewards_redeemed', 0, 'ALL', 'ALL'),
    m('campaign_acceptances', 1, 'ALL', 'ALL'),
  ],
  warnings: [
    'This period includes simulated activity (payment simulator or demo wallet). It is listed under assurance SIMULATED and is not real sales.',
    '1 completed guest order(s) are not linked to a signed-in customer; they count in sales but not in customer metrics.',
  ],
  warningCodes: ['SIMULATED', 'UNCLAIMED_GUESTS'],
};

describe('summarizeReport', () => {
  it('matches the owner1 2026 fixture and keeps simulated money apart', () => {
    const s = summarizeReport(OWNER1_2026);
    expect(s.recorded).toEqual({
      ordersCount: 7,
      grossMinor: 24500,
      refundedMinor: 3500,
      netSalesMinor: 21000,
      fullyRefunded: 0,
      customers: 3,
      returning: { value: 1, denominator: 3 },
      sellingDays: 2,
      stampsAwarded: 9,
      stampsReversed: 0,
    });
    expect(s.simulated.ordersCount).toBe(2);
    expect(s.simulated.netSalesMinor).toBe(6500);
    expect(s.simulated.stampsAwarded).toBe(2);
    expect(s.simulated.customers).toBe(1);
    expect(s.activity).toEqual({ rewardsRedeemed: 0, campaignAcceptances: 1 });
    expect(s.hasSimulated).toBe(true);
    expect(s.hasSales).toBe(true);
    expect(s.noSales).toBe(false);
    expect(s.warningCodes).toEqual(['SIMULATED', 'UNCLAIMED_GUESTS']);
  });

  it('builds one breakdown row per channel × assurance with the server average', () => {
    const s = summarizeReport(OWNER1_2026);
    expect(s.salesRows.map((r) => r.key)).toEqual(['IN_STORE|MERCHANT_CONFIRMED', 'IN_STORE|SIMULATED']);
    expect(s.salesRows[0]).toMatchObject({ orders: 7, grossMinor: 24500, refundedMinor: 3500, netMinor: 21000, averageMinor: 3500, simulated: false });
    expect(s.salesRows[1]).toMatchObject({ orders: 2, netMinor: 6500, averageMinor: 6250, simulated: true });
    expect(s.stampRows).toEqual([
      { channel: 'IN_STORE', awarded: 6, reversed: 0, simulatedAwarded: 2, simulatedReversed: 0 },
      { channel: 'VISIT', awarded: 2, reversed: 0, simulatedAwarded: 0, simulatedReversed: 0 },
      { channel: 'EXPERIENCE', awarded: 1, reversed: 0, simulatedAwarded: 0, simulatedReversed: 0 },
    ]);
  });

  it('adds merchant-confirmed and provider-verified rows, never simulated ones', () => {
    const s = summarizeReport({
      metrics: [
        m('net_sales_minor', 1000, 'IN_STORE', 'MERCHANT_CONFIRMED'),
        m('net_sales_minor', 2000, 'ONLINE', 'PROVIDER_VERIFIED'),
        m('net_sales_minor', 9999, 'BOX', 'SIMULATED'),
        m('completed_orders', 1, 'IN_STORE', 'MERCHANT_CONFIRMED'),
        m('completed_orders', 1, 'ONLINE', 'PROVIDER_VERIFIED'),
        m('completed_orders', 3, 'BOX', 'SIMULATED'),
      ],
      warningCodes: ['SIMULATED'],
    });
    expect(s.recorded.netSalesMinor).toBe(3000);
    expect(s.recorded.ordersCount).toBe(2);
    expect(s.simulated.netSalesMinor).toBe(9999);
    expect(s.simulated.ordersCount).toBe(3);
  });

  it('handles an empty period (only the activity rows)', () => {
    const s = summarizeReport({
      metrics: [m('rewards_redeemed', 0, 'ALL', 'ALL'), m('campaign_acceptances', 1, 'ALL', 'ALL')],
      warnings: ['No completed orders in this period.'],
      warningCodes: ['NO_SALES'],
    });
    expect(s.hasSales).toBe(false);
    expect(s.noSales).toBe(true);
    expect(s.hasSimulated).toBe(false);
    expect(s.recorded.netSalesMinor).toBe(0);
    expect(s.recorded.returning).toBeNull();
    expect(s.salesRows).toEqual([]);
    expect(s.activity.campaignAcceptances).toBe(1);
  });

  it('keeps a zero denominator (no NaN) and drops the average of a row without orders', () => {
    const s = summarizeReport({
      metrics: [
        m('returning_customers', 0, 'ALL', 'RECORDED', 0),
        m('completed_orders', 0, 'IN_STORE', 'MERCHANT_CONFIRMED'),
        m('average_order_value_minor', 0, 'IN_STORE', 'MERCHANT_CONFIRMED', 0),
      ],
    });
    expect(s.recorded.returning).toEqual({ value: 0, denominator: 0 });
    expect(s.salesRows[0].averageMinor).toBeNull();
  });
});

describe('reportWarningCodes', () => {
  it('prefers the server codes and falls back to the English sentences', () => {
    expect(reportWarningCodes({ warningCodes: ['NO_SALES', 'SOMETHING_NEW'] })).toEqual(['NO_SALES']);
    expect(reportWarningCodes({ warnings: OWNER1_2026.warnings })).toEqual(['SIMULATED', 'UNCLAIMED_GUESTS']);
    expect(reportWarningCodes({ warnings: ['No completed orders in this period.'] })).toEqual(['NO_SALES']);
  });
});
