// "Copy summary" (admin-programs §2.1): a deterministic paragraph built only from the Impact response, for the pitch
// or the evidence log (23-DEMO §7). Same numbers as the screen; simulated money is named and excluded.
import type { RegionalImpact } from '@liwa/api-client';
import { LOCALE_TAGS, formatAed, formatNumber, type Locale } from '@liwa/utils';

type Translate = (key: 'summary.text' | 'summary.demo', vars?: Record<string, string | number>) => string;

export function buildSummary(
  data: RegionalImpact,
  o: { fromDate: string; toDate: string; regionName: string; locale: Locale; t: Translate },
): string {
  const day = new Intl.DateTimeFormat(LOCALE_TAGS[o.locale].date, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const on = (date: string) => day.format(Date.parse(`${date}T12:00:00Z`));
  const n = (v: number) => formatNumber(v, o.locale);
  const text = o.t('summary.text', {
    from: on(o.fromDate),
    to: on(o.toDate),
    earning: n(data.who.earningBusinesses),
    region: o.regionName,
    net: formatAed(data.gains.recorded.netMinor, o.locale),
    customers: n(data.proof.customers),
    repeat: n(data.proof.repeatOrders),
    customerOrders: n(data.proof.customerOrders),
    multi: n(data.proof.multiBusinessCustomers),
    passports: n(data.proof.passportsStarted),
    stamps: n(data.proof.stampsAwarded.recorded),
    simNet: formatAed(data.gains.simulated.netMinor, o.locale),
  });
  return data.includesDemoBusinesses ? `${text}${o.t('summary.demo')}` : text;
}
