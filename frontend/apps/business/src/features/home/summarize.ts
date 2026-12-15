// Today's sales for Home. Same rule as biz-money's summarizeReport (§3.4): real money = MERCHANT_CONFIRMED +
// PROVIDER_VERIFIED rows; SIMULATED rows are shown apart and never added to the real figure.
// TODO(biz-money): switch to `summarizeReport` from '@/features/analytics' once it is exported (request filed).
import type { AnalyticsReport } from '@liwa/api-client';

const REAL = new Set(['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED']);

export interface TodaySales {
  netSalesMinor: number;
  orders: number;
  simulatedNetSalesMinor: number;
  simulatedOrders: number;
}

export function summarizeToday(report: Pick<AnalyticsReport, 'metrics'>): TodaySales {
  const sum = (name: string, ok: (assurance: string) => boolean) =>
    report.metrics.filter((m) => m.name === name && ok(m.assurance)).reduce((s, m) => s + m.value, 0);
  return {
    netSalesMinor: sum('net_sales_minor', (a) => REAL.has(a)),
    orders: sum('completed_orders', (a) => REAL.has(a)),
    simulatedNetSalesMinor: sum('net_sales_minor', (a) => a === 'SIMULATED'),
    simulatedOrders: sum('completed_orders', (a) => a === 'SIMULATED'),
  };
}
