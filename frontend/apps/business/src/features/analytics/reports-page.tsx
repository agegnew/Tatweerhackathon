'use client';

// /business/[businessId]/analytics (biz-money §2.4, FE-039): sales for a period in Liwa time, real sales apart from
// simulated activity, by channel and payment proof, plus Passport stamps. The period lives in the URL.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type { AnalyticsReport } from '@liwa/api-client';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import {
  Banner,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  Input,
  MetricCard,
  MetricGrid,
  MoneyText,
  Notice,
  PageHeader,
  Sheet,
  Skeleton,
  Spinner,
  type Column,
} from '@liwa/ui';
import { IconChart } from '@liwa/ui/icons';
import { formatPeriod, localPeriod, validateRange, type Period } from '@liwa/utils';
import { api, errorStatus, isForbidden } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { SimBadge, kit, moneyCopy } from '@/features/money';
import { repCopy } from './copy';
import { PRESETS, periodFromSearch, searchForPeriod, type PresetId } from './period';
import { reportWarningCodes, summarizeReport, type SalesRow } from './summarize';
import s from './analytics.module.css';

type Shown = { key: string; report: AnalyticsReport; period: Period };

export function ReportsPage() {
  const t = useT(repCopy);
  const { locale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { businessId } = useBusiness();
  const { period, invalid } = periodFromSearch(search);
  const key = `${period.from}|${period.to}`;
  const [customOpen, setCustomOpen] = useState(false);

  const query = useBusinessQuery(['report', period.from, period.to], async (signal) => {
    const res = await api.get<{ data: AnalyticsReport }>(`/businesses/${businessId}/reports`, { signal, query: { from: period.from, to: period.to } });
    return res.data;
  });

  // Keep the previous numbers (dimmed) while another period loads.
  const [shown, setShown] = useState<Shown | null>(null);
  if (query.data && (shown?.key !== key || shown.report !== query.data)) setShown({ key, report: query.data, period });
  const current = query.data ? { key, report: query.data, period } : query.error ? null : shown;
  const stale = !!current && current.key !== key;

  const go = (next: Pick<Period, 'preset' | 'fromDate' | 'toDate'>) => router.replace(`${pathname}${searchForPeriod(next)}`, { scroll: false });
  const pickPreset = (preset: PresetId) => go(localPeriod(preset));

  if (query.error && isForbidden(query.error)) return <NoAccess kind="section" section="analytics" />;

  const activePreset = period.preset === 'custom' ? 'custom' : period.preset;

  return (
    <div className={p.list}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      <div className={s.periodBar}>
        <div className={kit.chips} role="group" aria-label={t('periodLabel')}>
          {PRESETS.map((id) => (
            <button key={id} type="button" className={kit.chip} aria-pressed={activePreset === id} onClick={() => pickPreset(id)}>
              {t(`preset.${id}`)}
            </button>
          ))}
          <button type="button" className={kit.chip} aria-pressed={activePreset === 'custom'} onClick={() => setCustomOpen(true)}>
            {t('preset.custom')}
          </button>
        </div>
        <p className={s.periodMeta}>
          <span className={s.periodLabel}>{formatPeriod(period, locale)}</span>
          <span>{t('liwaTime')}</span>
          {query.fetching && current && (
            <span className={s.updating} role="status">
              <Spinner size={14} />
              {t('updating')}
            </span>
          )}
        </p>
      </div>

      {invalid && <Notice tone="pending">{t('badPeriod')}</Notice>}

      {!current ? (
        query.error ? (
          <ErrorState error={query.error} title={errorStatus(query.error) === 400 ? t('badPeriod') : t('loadFailed')} onRetry={query.reload} />
        ) : (
          <div aria-busy="true">
            <p className="liwa-sr-only" role="status">
              {t('loading')}
            </p>
            <MetricGrid>
              {[0, 1, 2, 3].map((i) => (
                <MetricCard key={i} label={<Skeleton width="50%" height={14} />} value={null} loading />
              ))}
            </MetricGrid>
          </div>
        )
      ) : (
        <ReportBody report={current.report} period={current.period} stale={stale} onLast30={period.preset === '30d' ? undefined : () => pickPreset('30d')} />
      )}

      {customOpen && (
        <CustomSheet
          open
          onClose={() => setCustomOpen(false)}
          initial={period}
          onApply={(fromDate, toDate) => {
            setCustomOpen(false);
            go({ preset: 'custom', fromDate, toDate });
          }}
        />
      )}
    </div>
  );
}

function ReportBody({ report, period, stale, onLast30 }: { report: AnalyticsReport; period: Period; stale: boolean; onLast30?: () => void }) {
  const t = useT(repCopy);
  const tm = useT(moneyCopy);
  const fmt = useFormat();
  const sum = summarizeReport(report);
  const codes = reportWarningCodes(report);
  // Server sentences this app doesn't know yet (only when the API sent no codes): shown as is, in English.
  const unknown = report.warningCodes?.length ? [] : report.warnings.filter((w) => reportWarningCodes({ warnings: [w] }).length === 0);
  const r = sum.recorded;
  const sim = sum.simulated;
  const empty = sum.noSales;

  const columns: Column<SalesRow>[] = [
    { key: 'channel', header: t('col.channel'), render: (row) => tm(`channel.${row.channel as 'IN_STORE'}`) },
    {
      key: 'proof',
      header: t('col.proof'),
      render: (row) => (
        <span className={s.proof}>
          {tm(`assurance.${row.assurance as 'MERCHANT_CONFIRMED'}`)}
          {row.simulated && <SimBadge size="s" />}
        </span>
      ),
    },
    { key: 'orders', header: t('col.orders'), numeric: true, render: (row) => fmt.number(row.orders) },
    { key: 'sold', header: t('col.sold'), numeric: true, render: (row) => <MoneyText minor={row.grossMinor} /> },
    { key: 'refunded', header: t('col.refunded'), numeric: true, render: (row) => <MoneyText minor={row.refundedMinor} /> },
    { key: 'net', header: t('col.net'), numeric: true, render: (row) => <MoneyText minor={row.netMinor} /> },
    {
      key: 'average',
      header: t('col.average'),
      numeric: true,
      render: (row) => (row.averageMinor === null ? t('dash') : <MoneyText minor={row.averageMinor} />),
    },
  ];

  const stampParts = sum.stampRows
    .filter((x) => x.awarded > 0 || x.simulatedAwarded > 0)
    .map((x) => {
      const base = t('stampsPart', { channel: tm(`channel.${x.channel as 'IN_STORE'}`), n: fmt.number(x.awarded) });
      return x.simulatedAwarded > 0 ? `${base} ${t('stampsSim', { n: fmt.number(x.simulatedAwarded) })}` : base;
    });

  const returning =
    r.returning && r.returning.denominator > 0
      ? t('metric.returningOf', {
          n: fmt.number(r.returning.value),
          d: fmt.number(r.returning.denominator),
          pct: fmt.percent(r.returning.value / r.returning.denominator),
        })
      : null;

  return (
    <div className={`${s.body} ${stale ? s.stale : ''}`} aria-busy={stale || undefined}>
      {codes
        .filter((c) => !(c === 'NO_SALES' && empty))
        .map((c) => (
          <Banner key={c} tone="info">
            {t(`warn.${c}`)}
          </Banner>
        ))}
      {unknown.map((w) => (
        <Banner key={w} tone="info">
          <span lang="en" dir="ltr">
            {w}
          </span>
        </Banner>
      ))}

      {empty ? (
        <EmptyState
          icon={<IconChart size={26} />}
          title={t('emptyTitle', { from: fmt.date(`${period.fromDate}T12:00:00Z`, 'medium'), to: fmt.date(`${period.toDate}T12:00:00Z`, 'medium') })}
          body={t('emptyBody')}
          as="h2"
          action={
            onLast30 ? (
              <Button variant="secondary" onClick={onLast30}>
                {t('last30')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <section className={s.section} aria-labelledby="rep-real">
          <h2 id="rep-real" className={s.sectionHead}>
            {t('realSales')}
          </h2>
          <MetricGrid>
            <MetricCard
              label={t('metric.net')}
              value={<MoneyText minor={r.netSalesMinor} />}
              sub={t('metric.netSub', { gross: fmt.money(r.grossMinor), refunded: fmt.money(r.refundedMinor) })}
              definition={t('def.net')}
            />
            <MetricCard
              label={t('metric.orders')}
              value={fmt.number(r.ordersCount)}
              sub={t('metric.ordersSub', { count: r.fullyRefunded })}
              definition={t('def.orders')}
            />
            <MetricCard
              label={t('metric.returning')}
              value={returning ?? t('dash')}
              sub={returning ? undefined : t('metric.noCustomers')}
              definition={t('def.returning')}
            />
            <MetricCard
              label={t('metric.stamps')}
              value={fmt.number(r.stampsAwarded)}
              sub={t('metric.stampsSub', { given: fmt.number(r.stampsAwarded), taken: fmt.number(r.stampsReversed) })}
              definition={t('def.stamps')}
            />
          </MetricGrid>
        </section>
      )}

      <ul className={s.smallRow}>
        {!empty && <li>{t('small.sellingDays', { n: fmt.number(r.sellingDays) })}</li>}
        <li>{t('small.rewards', { n: fmt.number(sum.activity.rewardsRedeemed) })}</li>
        <li>{t('small.campaigns', { n: fmt.number(sum.activity.campaignAcceptances) })}</li>
      </ul>

      {sum.hasSimulated && (
        <section className={s.sim} aria-labelledby="rep-sim">
          <h2 id="rep-sim" className={s.sectionHead}>
            {t('simulatedTitle')}
            <SimBadge size="s" />
          </h2>
          <p className={s.simLine}>
            {t('simLine', {
              orders: t('simOrders', { count: sim.ordersCount }),
              net: fmt.money(sim.netSalesMinor),
              gross: fmt.money(sim.grossMinor),
              refunded: fmt.money(sim.refundedMinor),
              customers: t('simCustomers', { count: sim.customers }),
              stamps: t('simStamps', { count: sim.stampsAwarded }),
            })}
          </p>
        </section>
      )}

      {sum.salesRows.length > 0 && (
        <section className={s.section} aria-labelledby="rep-breakdown">
          <h2 id="rep-breakdown" className={s.sectionHead}>
            {t('breakdown')}
          </h2>
          <DataTable columns={columns} rows={sum.salesRows} rowKey={(row) => row.key} caption={t('breakdownCaption')} />
        </section>
      )}

      <p className={s.stampsLine}>{stampParts.length > 0 ? `${t('stampsBy')} ${stampParts.join(' · ')}` : t('stampsNone')}</p>
    </div>
  );
}

function CustomSheet({
  open,
  onClose,
  initial,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  initial: Pick<Period, 'fromDate' | 'toDate'>;
  onApply: (fromDate: string, toDate: string) => void;
}) {
  const t = useT(repCopy);
  const [from, setFrom] = useState(initial.fromDate);
  const [to, setTo] = useState(initial.toDate);
  const [tried, setTried] = useState(false);
  const problem = validateRange(from, to);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('custom.title')}
      description={t('liwaTime')}
      variant="bottom"
      footer={
        <Button
          variant="primary"
          size="l"
          block
          onClick={() => {
            setTried(true);
            if (!problem) onApply(from, to);
          }}
        >
          {t('custom.apply')}
        </Button>
      }
    >
      <div className={s.dates}>
        <Field label={t('custom.from')}>
          <Input type="date" dir="ltr" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} enterKeyHint="next" />
        </Field>
        <Field label={t('custom.to')} error={tried && problem ? t(`custom.${problem}`) : undefined}>
          <Input type="date" dir="ltr" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} enterKeyHint="done" />
        </Field>
      </div>
    </Sheet>
  );
}
