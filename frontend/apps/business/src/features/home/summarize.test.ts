import { describe, expect, it } from 'vitest';
import { summarizeToday } from './summarize';

const row = (name: string, value: number, assurance: string, channel = 'IN_STORE') => ({ name, value, assurance, channel, definition: '' });

describe('summarizeToday', () => {
  it('keeps simulated money apart from real money', () => {
    const s = summarizeToday({
      metrics: [
        row('net_sales_minor', 2000, 'MERCHANT_CONFIRMED'),
        row('net_sales_minor', 1500, 'PROVIDER_VERIFIED', 'ONLINE'),
        row('net_sales_minor', 6500, 'SIMULATED', 'ONLINE'),
        row('completed_orders', 2, 'MERCHANT_CONFIRMED'),
        row('completed_orders', 1, 'PROVIDER_VERIFIED', 'ONLINE'),
        row('completed_orders', 2, 'SIMULATED', 'ONLINE'),
        row('gross_sales_minor', 9999, 'MERCHANT_CONFIRMED'),
      ],
    });
    expect(s).toEqual({ netSalesMinor: 3500, orders: 3, simulatedNetSalesMinor: 6500, simulatedOrders: 2 });
  });

  it('treats a missing row as zero', () => {
    expect(summarizeToday({ metrics: [] })).toEqual({ netSalesMinor: 0, orders: 0, simulatedNetSalesMinor: 0, simulatedOrders: 0 });
  });
});
