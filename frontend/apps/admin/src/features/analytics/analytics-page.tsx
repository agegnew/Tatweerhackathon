'use client';

// Insights (admin-programs §2.6, FE-039 admin): the BE-034 metrics for any period, grouped by how each sale was
// confirmed. Merchant-confirmed and provider-verified stay apart; simulated activity has its own dashed card and is
// never summed in. A missing (channel, assurance) row means zero; a ratio with a 0 denominator shows "—".
import { useState, type ReactNode } from 'react';
import { getRegionalImpact, type AnalyticsReport } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, EmptyState, ErrorState, LoadingArea, MetricCard, MetricGrid, PageHeader, SkeletonRows } from '@liwa/ui';
import { IconChart, IconInfo } from '@liwa/ui/icons';
import { adminPath, api } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { useQuery } from '@/core/use-query';
import { DemoDataBanner, NoAccess, PeriodPicker, SimulatedBadge, WarningNotices, isForbidden, programsStyles as ps, usePeriod } from '@/features/programs';
import { analyticsCopy } from './copy';
import s from './analytics.module.css';

type Metric = AnalyticsReport['metrics'][number];
type MetricName = keyof (typeof analyticsCopy)['en']['metric'];

const SALES: readonly MetricName[] = ['completed_orders', 'gross_sales_minor', 'refunded_minor', 'net_sales_minor', 'average_order_value_minor', 'fully_refunded_orders'];
const MONEY = new Set<string>(['gross_sales_minor', 'refunded_minor', 'net_sales_minor', 'average_order_value_minor']);
const CHANNEL_ORDER = ['IN_STORE', 'ONLINE', 'BOX', 'VISIT', 'EXPERIENCE', 'ALL'];
const KNOWN_CHANNELS = new Set(CHANNEL_ORDER);
const rank = (channel: string) => (CHANNEL_ORDER.includes(channel) ? CHANNEL_ORDER.indexOf(channel) : 99);

function pick(metrics: Metric[], name: string, assurance: string, channel = 'ALL'): Metric | undefined {
  return metrics.find((m) => m.name === name && m.assurance === assurance && m.channel === channel);
}

function channelsOf(metrics: Metric[], assurance: string, names: readonly string[]): string[] {
  const set = new Set(metrics.filter((m) => m.assurance === assurance && names.includes(m.name)).map((m) => m.channel));
  return [...set].sort((a, b) => rank(a) - rank(b));
}

export function AnalyticsPage() {
  const t = useT(analyticsCopy);
  const core = useT(coreCopy);
  const { regionId } = useRegion();
  const regionName = useRegionName();
  const periodState = usePeriod('30d');
  const { period, choosePreset } = periodState;

  const q = useQuery<AnalyticsReport>(`analytics:${regionId}:${period.from}:${period.to}`, async (signal) => {
    const res = await api.get<{ data: AnalyticsReport }>(adminPath(regionId, 'analytics'), { query: { from: period.from, to: period.to }, signal });
    return res.data;
  });

  // Demo label (FE-039): the analytics report has no demo flag; one cheap impact read (same permission) carries it.
  const demo = useQuery<boolean>(`analytics-demo:${regionId}:${period.from}:${period.to}`, async (signal) =>
    (await getRegionalImpact(regionId, { from: period.from, to: period.to }, { signal })).data.includesDemoBusinesses === true,
  );

  if (q.error && isForbidden(q.error)) return <NoAccess section="nav.insights" needs={['region.analytics.read']} />;

  const data = q.data;
  const empty = data ? data.warningCodes.includes('NO_SALES') && data.warningCodes.every((c) => c === 'NO_SALES') : false;

  return (
    <div className={`${u.page} ${u.pageWide}`}>
      {demo.data && <DemoDataBanner />}
      <PageHeader title={core('nav.insights')} subtitle={t('subtitle', { region: regionName })} />
      <PeriodPicker state={periodState} />
      {q.error && !data ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : !data ? (
        <LoadingArea loading label={core('state.loading')} fallback={<AnalyticsSkeleton />} />
      ) : (
        <div className={s.body} aria-busy={q.refreshing || undefined}>
          <WarningNotices codes={data.warningCodes} skip={empty ? ['NO_SALES'] : []} />
          {empty ? (
            <EmptyState
              icon={<IconChart size={26} />}
              title={t('empty')}
              body={t('emptyBody')}
              action={
                period.preset !== 'festival' ? (
                  <Button variant="secondary" onClick={() => choosePreset('festival')}>
                    {t('emptyAction')}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <RecordedSales metrics={data.metrics} />
              <div className={s.columns}>
                <Customers metrics={data.metrics} />
                <Stamps metrics={data.metrics} />
              </div>
            </>
          )}
          <Activity metrics={data.metrics} />
          {!empty && <Simulated metrics={data.metrics} />}
        </div>
      )}
    </div>
  );
}

/** One figure of a channel card: money in AED, ratios as "x of y", "—" when the denominator is 0. */
function MetricValue({ m, name }: { m: Metric | undefined; name: string }) {
  const f = useFormat();
  const t = useT(analyticsCopy);
  const value = m?.value ?? 0;
  if (name === 'average_order_value_minor') return m?.denominator ? <bdi>{f.money(value)}</bdi> : <>—</>;
  if (name === 'fully_refunded_orders') return <>{m?.denominator ? t('ofTotal', { value: f.number(value), total: f.number(m.denominator) }) : '—'}</>;
  if (MONEY.has(name)) return <bdi>{f.money(value)}</bdi>;
  return <>{f.number(value)}</>;
}

/** A card head with an (i) that opens the plain definitions of the card's figures. */
function Definitions({ names, children }: { names: readonly MetricName[]; children: ReactNode }) {
  const t = useT(analyticsCopy);
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className={s.cardHead}>
        {children}
        <button type="button" className={s.info} aria-expanded={open} aria-label={open ? t('hideDefinitions') : t('definitions')} onClick={() => setOpen((v) => !v)}>
          <IconInfo size={18} />
        </button>
      </div>
      {open && (
        <dl className={s.defs}>
          {names.map((n) => (
            <div key={n}>
              <dt>{t(`metric.${n}`)}</dt>
              <dd>{t(`def.${n}`)}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

function ChannelCard({ metrics, assurance, channel, simulated }: { metrics: Metric[]; assurance: string; channel: string; simulated?: boolean }) {
  const t = useT(analyticsCopy);
  const channelLabel = KNOWN_CHANNELS.has(channel) ? t(`channel.${channel as 'IN_STORE'}`) : channel;
  return (
    <article className={simulated ? s.simChannel : s.card}>
      <Definitions names={SALES}>
        <div className={s.cardTitles}>
          <h3 className={s.cardTitle}>{channelLabel}</h3>
          {!simulated && <p className={s.cardSub}>{t(`assurance.${assurance as 'MERCHANT_CONFIRMED'}`)}</p>}
        </div>
      </Definitions>
      <dl className={ps.figures}>
        {SALES.map((name) => (
          <div key={name} className={ps.figure}>
            <dt>{t(`metric.${name}`)}</dt>
            <dd className={u.tabular}><MetricValue m={pick(metrics, name, assurance, channel)} name={name} /></dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

function RecordedSales({ metrics }: { metrics: Metric[] }) {
  const t = useT(analyticsCopy);
  const cards = (['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED'] as const).flatMap((assurance) =>
    channelsOf(metrics, assurance, SALES).map((channel) => ({ assurance, channel })),
  );
  return (
    <section className={s.section} aria-labelledby="an-recorded">
      <header className={s.sectionHead}>
        <h2 id="an-recorded" className={s.sectionTitle}>
          {t('recorded')}
        </h2>
        <p className={s.sectionHint}>{t('recordedHint')}</p>
      </header>
      {cards.length === 0 ? (
        <p className={s.none}>{t('noRecorded')}</p>
      ) : (
        <div className={s.cards}>
          {cards.map((c) => (
            <ChannelCard key={`${c.assurance}:${c.channel}`} metrics={metrics} assurance={c.assurance} channel={c.channel} />
          ))}
        </div>
      )}
    </section>
  );
}

function Customers({ metrics }: { metrics: Metric[] }) {
  const t = useT(analyticsCopy);
  const f = useFormat();
  const distinct = pick(metrics, 'distinct_customers', 'RECORDED');
  const returning = pick(metrics, 'returning_customers', 'RECORDED');
  const days = pick(metrics, 'selling_days', 'RECORDED');
  const den = returning?.denominator ?? 0;
  return (
    <section className={s.section} aria-labelledby="an-customers">
      <h2 id="an-customers" className={s.sectionTitle}>
        {t('customers')}
      </h2>
      <MetricGrid className={s.grid}>
        <MetricCard label={t('metric.distinct_customers')} value={f.number(distinct?.value ?? 0)} definition={t('def.distinct_customers')} />
        <MetricCard
          label={t('metric.returning_customers')}
          value={den > 0 ? t('ofTotal', { value: f.number(returning?.value ?? 0), total: f.number(den) }) : '—'}
          sub={den > 0 ? f.percent((returning?.value ?? 0) / den, 0) : t('noneYet')}
          definition={t('def.returning_customers')}
        />
        <MetricCard label={t('metric.selling_days')} value={f.number(days?.value ?? 0)} definition={t('def.selling_days')} />
      </MetricGrid>
    </section>
  );
}

function Stamps({ metrics }: { metrics: Metric[] }) {
  const t = useT(analyticsCopy);
  const f = useFormat();
  // Recorded = every assurance except SIMULATED, per channel.
  const byChannel = new Map<string, { awarded: number; reversed: number }>();
  for (const m of metrics) {
    if (m.assurance === 'SIMULATED' || (m.name !== 'stamps_awarded' && m.name !== 'stamps_reversed')) continue;
    const row = byChannel.get(m.channel) ?? { awarded: 0, reversed: 0 };
    if (m.name === 'stamps_awarded') row.awarded += m.value;
    else row.reversed += m.value;
    byChannel.set(m.channel, row);
  }
  const rows = [...byChannel.entries()].sort(([a], [b]) => rank(a) - rank(b));
  return (
    <section className={s.section} aria-labelledby="an-stamps">
      <header className={s.sectionHead}>
        <h2 id="an-stamps" className={s.sectionTitle}>
          {t('stamps')}
        </h2>
        <p className={s.sectionHint}>{t('stampsHint')}</p>
      </header>
      {rows.length === 0 ? (
        <p className={s.none}>{t('noStamps')}</p>
      ) : (
        <MetricGrid className={s.grid}>
          {rows.map(([channel, r]) => (
            <MetricCard
              key={channel}
              label={KNOWN_CHANNELS.has(channel) ? t(`channel.${channel as 'IN_STORE'}`) : channel}
              value={f.number(r.awarded)}
              sub={t('reversed', { count: f.number(r.reversed) })}
              definition={`${t('def.stamps_awarded')} ${t('def.stamps_reversed')}`}
            />
          ))}
        </MetricGrid>
      )}
    </section>
  );
}

function Activity({ metrics }: { metrics: Metric[] }) {
  const t = useT(analyticsCopy);
  const f = useFormat();
  return (
    <section className={s.section} aria-labelledby="an-activity">
      <h2 id="an-activity" className={s.sectionTitle}>
        {t('activity')}
      </h2>
      <MetricGrid className={s.grid}>
        <MetricCard label={t('metric.rewards_redeemed')} value={f.number(pick(metrics, 'rewards_redeemed', 'ALL')?.value ?? 0)} definition={t('def.rewards_redeemed')} />
        <MetricCard label={t('metric.campaign_acceptances')} value={f.number(pick(metrics, 'campaign_acceptances', 'ALL')?.value ?? 0)} definition={t('def.campaign_acceptances')} />
      </MetricGrid>
    </section>
  );
}

function Simulated({ metrics }: { metrics: Metric[] }) {
  const t = useT(analyticsCopy);
  const f = useFormat();
  const channels = channelsOf(metrics, 'SIMULATED', SALES);
  const distinct = pick(metrics, 'distinct_customers', 'SIMULATED');
  const returning = pick(metrics, 'returning_customers', 'SIMULATED');
  const days = pick(metrics, 'selling_days', 'SIMULATED');
  const stamps = metrics.filter((m) => m.assurance === 'SIMULATED' && m.name === 'stamps_awarded').reduce((sum, m) => sum + m.value, 0);
  const has = channels.length > 0 || (distinct?.value ?? 0) > 0 || stamps > 0;
  return (
    <section className={ps.simCard} aria-labelledby="an-sim">
      <div className={ps.simHead}>
        <h2 id="an-sim" className={ps.simTitle}>
          {t('simulated')}
        </h2>
        <SimulatedBadge />
      </div>
      <p className={s.sectionHint}>{t('simulatedBody')}</p>
      {!has ? (
        <p className={s.none}>{t('noSimulated')}</p>
      ) : (
        <>
          {channels.length > 0 && (
            <div className={s.cards}>
              {channels.map((channel) => (
                <ChannelCard key={channel} metrics={metrics} assurance="SIMULATED" channel={channel} simulated />
              ))}
            </div>
          )}
          <dl className={ps.figures}>
            <div className={ps.figure}>
              <dt>{t('metric.distinct_customers')}</dt>
              <dd className={u.tabular}>{f.number(distinct?.value ?? 0)}</dd>
            </div>
            <div className={ps.figure}>
              <dt>{t('metric.returning_customers')}</dt>
              <dd className={u.tabular}>
                {returning?.denominator ? t('ofTotal', { value: f.number(returning.value), total: f.number(returning.denominator) }) : '—'}
              </dd>
            </div>
            <div className={ps.figure}>
              <dt>{t('metric.selling_days')}</dt>
              <dd className={u.tabular}>{f.number(days?.value ?? 0)}</dd>
            </div>
            <div className={ps.figure}>
              <dt>{t('metric.stamps_awarded')}</dt>
              <dd className={u.tabular}>{f.number(stamps)}</dd>
            </div>
          </dl>
        </>
      )}
    </section>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className={s.body}>
      <SkeletonRows count={2} />
      <MetricGrid>
        {[0, 1, 2].map((i) => (
          <MetricCard key={i} label="" value="" loading />
        ))}
      </MetricGrid>
      <SkeletonRows count={2} />
    </div>
  );
}
