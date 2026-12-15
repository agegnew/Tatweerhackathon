'use client';

// /business/[businessId]/settlements (biz-money §2.3, FE-037): simulated Liwa Box payout statements. Read-only: there
// is no "Request payout" or "Release" button anywhere in the business app. `?order=<id>` (from the Liwa Box panel)
// scrolls to that order's statement.
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { Banner, Button, ButtonLink, EmptyState, ErrorState, MoneyText, PageHeader, Skeleton, SkeletonRows } from '@liwa/ui';
import { IconWallet } from '@liwa/ui/icons';
import { isForbidden } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { SETTLEMENT_STATUSES, SimBadge, kit, moneyCopy, type SettlementStatus } from '@/features/money';
import { settleCopy } from './copy';
import { StatementCard } from './statement-card';
import { summarize } from './summary';
import { useOrderLookups, useSettlements } from './use-settlements';
import s from './settlements.module.css';

type Filter = 'ALL' | SettlementStatus;
const FILTERS: readonly Filter[] = ['ALL', ...SETTLEMENT_STATUSES];
const SUMMARY: readonly SettlementStatus[] = ['PENDING', 'ELIGIBLE', 'HELD', 'SIMULATED_PAID'];

export function MoneyPage() {
  const t = useT(settleCopy);
  const tm = useT(moneyCopy);
  const fmt = useFormat();
  const biz = useBusiness();
  const search = useSearchParams();
  const focusOrder = search.get('order');
  const query = useSettlements();
  const [filter, setFilter] = useState<Filter>('ALL');
  const canReadOrders = biz.can('orders.read');

  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const orderIds = useMemo(() => items.map((x) => x.orderId), [items]);
  const lookups = useOrderLookups(orderIds, canReadOrders);
  const totals = useMemo(() => summarize(items), [items]);
  const shown = filter === 'ALL' ? items : items.filter((x) => x.status === filter);
  const hasMore = !!query.data?.nextCursor;

  // Deep link from the Liwa Box panel: bring that statement into view once it is on screen.
  const focusPresent = !!focusOrder && items.some((x) => x.orderId === focusOrder);
  useEffect(() => {
    if (!focusPresent || !focusOrder) return;
    document.getElementById(`statement-${focusOrder}`)?.scrollIntoView({ block: 'center' });
  }, [focusPresent, focusOrder]);

  if (query.error && isForbidden(query.error)) return <NoAccess kind="section" section="settlements" />;

  return (
    <div className={p.list}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} badges={<SimBadge />} />
      <Banner tone="info">
        {t('banner')} {t('normalSales')}
      </Banner>

      {query.loading ? (
        <div aria-busy="true" className={p.stack}>
          <p className="liwa-sr-only" role="status">
            {t('loading')}
          </p>
          <Skeleton height={200} radius={24} />
          <SkeletonRows count={3} height={170} />
        </div>
      ) : query.error ? (
        <ErrorState error={query.error} title={t('loadFailed')} onRetry={query.reload} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<IconWallet size={26} />}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={
            biz.can('campaigns.read') ? (
              <ButtonLink href={`/${biz.businessId}/campaigns`} variant="secondary">
                {t('seeCampaigns')}
              </ButtonLink>
            ) : undefined
          }
        />
      ) : (
        <>
          <section className={s.summary} aria-labelledby="money-summary">
            <h2 id="money-summary" className={s.summaryHead}>
              {t('summaryTitle', { count: items.length })}
              <SimBadge size="s" />
            </h2>
            <dl className={s.summaryRows}>
              {[...SUMMARY, ...(totals.REVERSED.count > 0 ? (['REVERSED'] as const) : [])].map((status) => (
                <div key={status}>
                  <dt>{tm(`settlement.${status}`)}</dt>
                  <dd>
                    <MoneyText minor={totals[status].minor} />
                  </dd>
                  <dd className={s.count}>{t('count', { n: fmt.number(totals[status].count) })}</dd>
                </div>
              ))}
            </dl>
            {hasMore && <p className={s.note}>{t('summaryMore')}</p>}
          </section>

          <div className={kit.chips} role="group" aria-label={t('filterLabel')}>
            {FILTERS.map((f) => {
              const n = f === 'ALL' ? items.length : totals[f].count;
              return (
                <button key={f} type="button" className={kit.chip} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {t(`filter.${f}`)}
                  <span className={kit.chipCount}>{fmt.number(n)}</span>
                </button>
              );
            })}
          </div>

          {shown.length === 0 ? (
            <p className={p.muted}>
              {t('filterEmpty')} {hasMore ? t('filterEmptyMore') : ''}
            </p>
          ) : (
            <ul className={s.cards}>
              {shown.map((st) => (
                <li key={st.id}>
                  <StatementCard
                    settlement={st}
                    businessId={biz.businessId}
                    canReadOrders={canReadOrders}
                    lookup={lookups[st.orderId]}
                    highlighted={st.orderId === focusOrder}
                  />
                </li>
              ))}
            </ul>
          )}

          {hasMore && (
            <div className={s.more}>
              {query.moreError !== null && <ErrorState error={query.moreError} title={t('loadMoreFailed')} />}
              <Button variant="secondary" loading={query.moreLoading} onClick={() => void query.loadMore()}>
                {t('loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
