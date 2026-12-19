'use client';

// The admin index (admin-programs §2.1): who in the region gains, what they gain, and the proof, from one call
// (GET /v1/admin/regions/{r}/impact). Recorded money is the hero; simulated activity sits in its own dashed boxes and
// is never added in. Members without region.analytics.read (or a 403) get the "Your work" overview instead.
import { useState, type ReactNode } from 'react';
import { getRegionalImpact, type RegionalImpact } from '@liwa/api-client';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, EmptyState, ErrorState, LoadingArea, MetricCard, MetricGrid, PageHeader, Skeleton } from '@liwa/ui';
import { IconChart, IconCopy, IconExternal, IconGift } from '@liwa/ui/icons';
import { formatPeriod } from '@liwa/utils';
import { coreCopy } from '@/core/copy';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { useQuery } from '@/core/use-query';
import { ActivityFeed, AttentionStrip, OverviewPage } from '@/features/overview';
import { DemoDataBanner, PeriodPicker, SimulatedBadge, WarningNotices, isForbidden, programsStyles as ps, useCopy, usePeriod } from '@/features/programs';
import { impactCopy } from './copy';
import { PresentView } from './present';
import { buildSummary } from './summary';
import { TrendChart } from './trend-chart';
import s from './impact.module.css';

export function ImpactIndexPage() {
  const { can } = useRegion();
  if (!can('region.analytics.read')) return <OverviewPage />;
  return <ImpactDashboard />;
}

function ImpactDashboard() {
  const t = useT(impactCopy);
  const core = useT(coreCopy);
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const regionName = useRegionName();
  const periodState = usePeriod('30d');
  const { period, choosePreset } = periodState;
  const copy = useCopy();
  const [presenting, setPresenting] = useState(false);

  const key = `impact:${regionId}:${period.from}:${period.to}`;
  const q = useQuery<RegionalImpact>(key, async (signal) => (await getRegionalImpact(regionId, { from: period.from, to: period.to }, { signal })).data);

  // Keep the last answer on screen (dimmed) while another period loads, instead of flashing skeletons.
  const [held, setHeld] = useState<{ regionId: string; data: RegionalImpact } | null>(null);
  if (q.data && held?.data !== q.data) setHeld({ regionId, data: q.data });
  const data = q.data ?? (held?.regionId === regionId && q.loading ? held.data : undefined);
  const stale = !q.data && data !== undefined;

  if (q.error && !q.data && isForbidden(q.error)) return <OverviewPage />;

  const summary = () => (data ? buildSummary(data, { fromDate: period.fromDate, toDate: period.toDate, regionName, locale, t }) : '');
  const onCopy = () => void copy(summary(), t('copied'));

  return (
    <div className={`${u.page} ${u.pageWide} ${s.page}`}>
      {data?.includesDemoBusinesses && <DemoDataBanner />}
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle', { region: regionName })}
        actions={
          data ? (
            <div className={`${u.inline} ${u.desktopOnly}`}>
              <ButtonLink href="/wall" external variant="ghost" iconEnd={<IconExternal size={16} />}>
                {t('wall')}
              </ButtonLink>
              <Button variant="secondary" iconStart={<IconChart size={18} />} onClick={() => setPresenting(true)}>
                {t('present')}
              </Button>
              <Button variant="primary" iconStart={<IconCopy size={18} />} onClick={onCopy}>
                {t('copySummary')}
              </Button>
            </div>
          ) : undefined
        }
      />
      <PeriodPicker state={periodState} />

      {q.error && !data ? (
        <ErrorState error={q.error} onRetry={q.reload} />
      ) : !data ? (
        <LoadingArea loading label={core('state.loading')} fallback={<DashboardSkeleton />} />
      ) : (
        <div className={`${s.body} ${stale ? s.stale : ''}`} aria-busy={stale || q.refreshing || undefined}>
          <Hero data={data} rangeLabel={formatPeriod(period, locale)} onFestival={period.preset === 'festival' ? undefined : () => choosePreset('festival')} />
          <AttentionStrip />
          <WarningNotices codes={data.warningCodes} guestOrders={data.proof.guestOrders} skip={['DEMO_BUSINESSES']} />
          <div className={s.sections}>
            <Who data={data} />
            {!isEmpty(data) && <What data={data} />}
            {!isEmpty(data) && <Proof data={data} />}
          </div>
          {!isEmpty(data) && (
            <div className={s.pair}>
              <TrendChart days={data.days} />
              <SimulatedActivity data={data} />
            </div>
          )}
          <Meaning />
        </div>
      )}

      <ActivityFeed />

      {data && (
        <div className={u.actionBar} data-action-bar>
          <Button variant="secondary" size="l" iconStart={<IconChart size={18} />} onClick={() => setPresenting(true)}>
            {t('present')}
          </Button>
          <Button variant="primary" size="l" iconStart={<IconCopy size={18} />} onClick={onCopy}>
            {t('copySummary')}
          </Button>
        </div>
      )}
      {data && <PresentView open={presenting} onClose={() => setPresenting(false)} data={data} period={period} regionName={regionName} />}
    </div>
  );
}

function isEmpty(d: RegionalImpact): boolean {
  return d.gains.recorded.completedOrders === 0 && d.gains.simulated.completedOrders === 0;
}

function Hero({ data, rangeLabel, onFestival }: { data: RegionalImpact; rangeLabel: string; onFestival?: () => void }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const r = data.gains.recorded;
  if (isEmpty(data))
    return (
      <EmptyState
        icon={<IconChart size={26} />}
        title={t('headlineEmpty')}
        body={onFestival ? t('emptyTry') : undefined}
        action={
          onFestival ? (
            <Button variant="secondary" onClick={onFestival}>
              {t('emptyAction')}
            </Button>
          ) : undefined
        }
      />
    );
  const headline =
    r.completedOrders > 0
      ? t('headline', {
          businesses: t('nBusinesses', { count: data.who.earningBusinesses }),
          net: f.money(r.netMinor),
          visitors: t('nVisitors', { count: data.proof.customers }),
        })
      : t('headlineSimOnly', { orders: t('nSimOrders', { count: data.gains.simulated.completedOrders }) });
  return (
    <section className={s.hero} aria-labelledby="impact-hero">
      <p className={s.kicker}>{t('kicker', { range: rangeLabel })}</p>
      <p id="impact-hero" className={s.heroLabel}>
        {t('heroLabel')}
      </p>
      <p className={s.heroValue}>
        <bdi>{f.money(r.netMinor)}</bdi>
      </p>
      {r.refundedMinor > 0 && (
        <p className={s.heroSplit}>
          <bdi>{t('heroSplit', { gross: f.money(r.grossMinor), refunded: f.money(r.refundedMinor) })}</bdi>
        </p>
      )}
      <p className={s.headline}>{headline}</p>
    </section>
  );
}

function Section({ id, title, hint, children }: { id: string; title: string; hint: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={id}>
      <header className={s.sectionHead}>
        <h2 id={id} className={s.sectionTitle}>
          {title}
        </h2>
        <p className={s.sectionHint}>{hint}</p>
      </header>
      {children}
    </section>
  );
}

function Who({ data }: { data: RegionalImpact }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const w = data.who;
  return (
    <Section id="impact-who" title={t('who')} hint={t('whoHint')}>
      <MetricGrid className={s.grid}>
        <MetricCard
          label={t('tiles.verified')}
          value={f.number(w.verifiedBusinesses)}
          sub={w.pendingBusinesses > 0 ? t('tiles.verifiedPending', { count: w.pendingBusinesses }) : undefined}
          definition={t('def.verified')}
        />
        <MetricCard
          label={t('tiles.earning')}
          value={f.number(w.earningBusinesses)}
          sub={t('tiles.earningSub', { count: w.newlyEarningBusinesses })}
          definition={t('def.earning')}
        />
        <MetricCard label={t('tiles.campaign')} value={f.number(w.campaignBusinesses)} sub={t('tiles.campaignSub')} definition={t('def.campaign')} />
        <MetricCard
          label={t('tiles.share')}
          value={w.largestBusinessShareBp === null ? '—' : f.percent(w.largestBusinessShareBp / 10_000, 0)}
          sub={w.largestBusinessShareBp === null ? t('tiles.shareNone') : t('tiles.shareSub')}
          definition={t('def.share')}
        />
      </MetricGrid>
    </Section>
  );
}

function What({ data }: { data: RegionalImpact }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const r = data.gains.recorded;
  return (
    <Section id="impact-what" title={t('what')} hint={t('whatHint')}>
      <MetricGrid className={s.grid}>
        <MetricCard
          className={s.wide}
          label={t('tiles.split')}
          value={<bdi>{f.money(r.inStoreNetMinor)}</bdi>}
          sub={
            <span className={s.splitSub}>
              <span>{t('tiles.inStore')}</span>
              <span aria-hidden="true">·</span>
              <span>
                {t('tiles.online')} <bdi>{f.money(r.onlineNetMinor)}</bdi>
              </span>
            </span>
          }
          definition={t('def.split')}
        />
        <MetricCard
          className={s.wide}
          label={t('tiles.average')}
          value={r.averageNetPerEarningBusinessMinor === null ? '—' : <bdi>{f.money(r.averageNetPerEarningBusinessMinor)}</bdi>}
          sub={r.averageNetPerEarningBusinessMinor === null ? t('tiles.averageNone') : undefined}
          definition={t('def.average')}
        />
        <MetricCard label={t('tiles.rewards')} value={f.number(data.gains.rewardsRedeemed)} sub={t('tiles.rewardsSub')} definition={t('def.rewards')} />
      </MetricGrid>
      <LiwaBox data={data} />
    </Section>
  );
}

function LiwaBox({ data }: { data: RegionalImpact }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const b = data.gains.liwaBox;
  return (
    <section className={ps.simCard} aria-labelledby="impact-box">
      <div className={ps.simHead}>
        <h3 id="impact-box" className={ps.simTitle}>
          <IconGift size={18} className={s.titleIcon} /> {t('box.title')}
        </h3>
        <SimulatedBadge />
      </div>
      <p className={s.cardSub}>{t('box.body')}</p>
      <dl className={ps.figures}>
        <Figure label={t('box.sold')} value={f.number(b.boxesSold)} />
        <Figure label={t('box.sales')} value={<bdi>{f.money(b.boxSalesMinor)}</bdi>} />
        <Figure label={t('box.agreed')} value={<bdi>{f.money(b.merchantPayoutsAgreedMinor)}</bdi>} />
        <Figure label={t('box.released')} value={<bdi>{f.money(b.merchantPayoutsReleasedMinor)}</bdi>} />
        <Figure
          label={t('box.sponsor')}
          value={<bdi>{t('box.sponsorValue', { committed: f.money(b.sponsorCommittedMinor), used: f.money(b.sponsorUsedMinor) })}</bdi>}
          wide
        />
        <Figure label={t('box.shops')} value={f.number(data.who.boxBusinesses)} />
      </dl>
      <p className={s.defNote}>{t('def.box')}</p>
    </section>
  );
}

function Figure({ label, value, wide }: { label: string; value: ReactNode; wide?: boolean }) {
  return (
    <div className={`${ps.figure} ${wide ? s.figureWide : ''}`}>
      <dt>{label}</dt>
      <dd className={u.tabular}>{value}</dd>
    </div>
  );
}

function Proof({ data }: { data: RegionalImpact }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const p = data.proof;
  const hasOrders = p.customerOrders > 0;
  return (
    <Section id="impact-proof" title={t('proof')} hint={t('proofHint')}>
      <MetricGrid className={s.grid}>
        <MetricCard label={t('tiles.customers')} value={f.number(p.customers)} sub={t('tiles.customersSub')} definition={t('def.customers')} />
        <MetricCard
          label={t('tiles.repeat')}
          value={hasOrders ? t('tiles.repeatOf', { value: f.number(p.repeatOrders), total: f.number(p.customerOrders) }) : '—'}
          sub={hasOrders ? `${f.percent(p.repeatOrders / p.customerOrders, 0)} · ${t('tiles.repeatSub')}` : t('tiles.noOrders')}
          definition={t('def.repeat')}
        />
        <MetricCard label={t('tiles.multi')} value={f.number(p.multiBusinessCustomers)} sub={t('tiles.multiSub')} definition={t('def.multi')} />
        <MetricCard
          label={t('tiles.online2')}
          value={f.number(p.continuedOnlineOrders.recorded)}
          sub={p.continuedOnlineOrders.simulated > 0 ? t('tiles.onlineSub', { count: f.number(p.continuedOnlineOrders.simulated) }) : t('tiles.onlineSubNone')}
          definition={t('def.online')}
        />
        <MetricCard
          className={s.wide}
          label={t('tiles.stamps')}
          value={f.number(p.stampsAwarded.recorded)}
          sub={
            <>
              {t('tiles.stampsSub', { collectors: f.number(p.stampCollectors), passports: f.number(p.passportsStarted) })}
              {p.stampsAwarded.simulated > 0 && (
                <>
                  <br />
                  {t('tiles.stampsSim', { count: f.number(p.stampsAwarded.simulated) })}
                </>
              )}
            </>
          }
          definition={t('def.stamps')}
        />
        <MetricCard
          label={t('tiles.reviews')}
          value={f.number(p.reviewsPublished)}
          sub={p.averageRating === null ? t('tiles.reviewsNone') : t('tiles.reviewsAvg', { avg: f.number(p.averageRating, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}
          definition={t('def.reviews')}
        />
        <MetricCard label={t('tiles.follows')} value={f.number(p.followsAdded)} sub={t('tiles.followsSub', { count: p.marketingOptIns })} definition={t('def.follows')} />
        <MetricCard label={t('tiles.events')} value={f.number(p.eventsPublished)} sub={t('tiles.eventsSub', { count: p.postsPublished })} definition={t('def.events')} />
      </MetricGrid>
    </Section>
  );
}

function SimulatedActivity({ data }: { data: RegionalImpact }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const sim = data.gains.simulated;
  return (
    <section className={ps.simCard} aria-labelledby="impact-sim">
      <div className={ps.simHead}>
        <h3 id="impact-sim" className={ps.simTitle}>
          {t('sim.title')}
        </h3>
        <SimulatedBadge />
      </div>
      <p className={s.cardSub}>{t('sim.body')}</p>
      <dl className={ps.figures}>
        <Figure label={t('sim.orders')} value={f.number(sim.completedOrders)} />
        <Figure label={t('sim.net')} value={<bdi>{f.money(sim.netMinor)}</bdi>} />
        <Figure label={t('sim.shops')} value={f.number(data.who.simulatedEarningBusinesses)} />
        <Figure label={t('sim.stamps')} value={f.number(data.proof.stampsAwarded.simulated)} />
        <Figure label={t('sim.online')} value={f.number(data.proof.continuedOnlineOrders.simulated)} />
      </dl>
      <p className={s.defNote}>{t('def.sim')}</p>
    </section>
  );
}

function Meaning() {
  const t = useT(impactCopy);
  return (
    <section className={s.meaning} aria-labelledby="impact-meaning">
      <div>
        <h2 id="impact-meaning" className={s.cardTitle}>
          {t('meaning.title')}
        </h2>
        <ul className={s.meaningList}>
          <li>{t('meaning.p1')}</li>
          <li>{t('meaning.p2')}</li>
          <li>{t('meaning.p3')}</li>
        </ul>
      </div>
      <div>
        <h2 className={s.cardTitle}>{t('meaning.notTitle')}</h2>
        <ul className={s.meaningList}>
          <li>{t('meaning.n1')}</li>
          <li>{t('meaning.n2')}</li>
        </ul>
      </div>
    </section>
  );
}

function DashboardSkeleton() {
  return (
    <div className={s.body} aria-hidden="true">
      <div className={s.hero}>
        <Skeleton width="40%" height={14} />
        <Skeleton width="60%" height={52} />
        <Skeleton width="85%" height={18} />
      </div>
      <div className={s.sections}>
        {[0, 1, 2].map((i) => (
          <div key={i} className={s.section}>
            <Skeleton width="45%" height={20} />
            <MetricGrid className={s.grid}>
              {[0, 1, 2, 3].map((j) => (
                <MetricCard key={j} label="" value="" loading />
              ))}
            </MetricGrid>
          </div>
        ))}
      </div>
    </div>
  );
}
