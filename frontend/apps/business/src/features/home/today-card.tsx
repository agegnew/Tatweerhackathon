'use client';

// "Today" on Home for a verified business (biz-core §3.5): today's sales (analytics.read) and open orders
// (orders.read), each with its own loading and error, then the quick actions the member is allowed to use.
// No money figure is ever rendered without analytics.read (FE-007 "no finance data" for staff).
import type { AnalyticsReport } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { ButtonLink, ErrorState, MoneyText, Skeleton, TextLink } from '@liwa/ui';
import { IconBag, IconExternal, IconPlus, IconReceipt, IconScan } from '@liwa/ui/icons';
import { localPeriod, windowQuery } from '@liwa/utils';
import { api } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { canSeeSection } from '@/core/permissions';
import p from '@/core/page.module.css';
import { homeCopy } from './copy';
import h from './home.module.css';
import { summarizeToday } from './summarize';

const OPEN_STATUSES = 'CONFIRMED,PREPARING,READY';

export function TodayCard() {
  const t = useT(homeCopy);
  const { businessId, can, permissions } = useBusiness();
  const fmt = useFormat();
  const period = localPeriod('today');

  const sales = useBusinessQuery(
    can('analytics.read') ? ['report', period.fromDate] : null,
    async (signal) => {
      const res = await api.get<{ data: AnalyticsReport }>(`/businesses/${businessId}/reports`, { signal, query: windowQuery(period) });
      return summarizeToday(res.data);
    },
    { refetchOnFocus: true },
  );

  const orders = useBusinessQuery(
    can('orders.read') ? ['open-orders'] : null,
    async (signal) => {
      const res = await api.get<{ data: unknown[]; page?: { nextCursor: string | null } }>(`/businesses/${businessId}/orders`, {
        signal,
        query: { status: OPEN_STATUSES, limit: 100 },
      });
      return { count: res.data.length, more: !!res.page?.nextCursor };
    },
    { refetchOnFocus: true },
  );

  const showFigures = can('analytics.read') || can('orders.read');

  return (
    <section className={p.card} aria-labelledby="today-title">
      <h2 id="today-title" className={p.cardTitle}>
        {t('today.title')}
      </h2>
      {showFigures && (
        <div className={h.figures}>
          {can('analytics.read') && (
            <div className={h.figure}>
              <p className={h.figureLabel}>{t('today.sales')}</p>
              {sales.loading ? (
                <Skeleton height={34} width="70%" />
              ) : sales.error ? (
                <ErrorState error={sales.error} title={t('today.salesFailed')} onRetry={sales.reload} />
              ) : sales.data ? (
                <>
                  <p className={h.figureValue}>
                    <MoneyText minor={sales.data.netSalesMinor} />
                  </p>
                  <p className={h.figureNote}>{t('today.salesOrders', { count: sales.data.orders })}</p>
                  {sales.data.simulatedNetSalesMinor !== 0 && (
                    <p className={`${h.figureNote} ${h.simulated}`}>{t('today.simulated', { amount: fmt.money(sales.data.simulatedNetSalesMinor) })}</p>
                  )}
                  {canSeeSection(permissions, 'analytics') && <TextLink href={`/${businessId}/analytics`}>{t('today.seeReports')}</TextLink>}
                </>
              ) : null}
            </div>
          )}
          {can('orders.read') && (
            <div className={h.figure}>
              <p className={h.figureLabel}>{t('today.openOrders')}</p>
              {orders.loading ? (
                <Skeleton height={34} width="40%" />
              ) : orders.error ? (
                <ErrorState error={orders.error} title={t('today.ordersFailed')} onRetry={orders.reload} />
              ) : orders.data ? (
                <>
                  <p className={h.figureValue}>{orders.data.more ? `${fmt.number(100)}+` : fmt.number(orders.data.count)}</p>
                  <p className={h.figureNote}>{t('today.openOrdersHint')}</p>
                  <TextLink href={`/${businessId}/orders`}>{t('today.seeOrders')}</TextLink>
                </>
              ) : null}
            </div>
          )}
        </div>
      )}
      <QuickActions />
    </section>
  );
}

export function QuickActions({ ordersOnly }: { ordersOnly?: boolean }) {
  const t = useT(homeCopy);
  const { businessId, can, permissions, isVerified } = useBusiness();
  const sell = !ordersOnly && can('checkout.create');
  const counter = !ordersOnly && canSeeSection(permissions, 'counter');
  const addProduct = !ordersOnly && can('products.write');
  const orders = ordersOnly && can('orders.read');
  const publicPage = !ordersOnly && isVerified;
  if (!sell && !counter && !addProduct && !orders && !publicPage) return null;
  return (
    <div className={h.quick} aria-label={t('actions.title')} role="group">
      {sell && (
        <ButtonLink href={`/${businessId}/sell`} variant="primary" size="l" block className={h.quickPrimary} iconStart={<IconBag size={20} />}>
          {t('actions.sell')}
        </ButtonLink>
      )}
      {orders && (
        <ButtonLink href={`/${businessId}/orders`} variant="primary" size="l" block className={h.quickPrimary} iconStart={<IconReceipt size={20} />}>
          {t('actions.orders')}
        </ButtonLink>
      )}
      {counter && (
        <ButtonLink href={`/${businessId}/counter`} variant="secondary" block iconStart={<IconScan size={20} />}>
          {t('actions.counter')}
        </ButtonLink>
      )}
      {addProduct && (
        <ButtonLink href={`/${businessId}/catalog`} variant="secondary" block iconStart={<IconPlus size={20} />}>
          {t('actions.addProduct')}
        </ButtonLink>
      )}
      {publicPage && (
        <ButtonLink href={`/businesses/${businessId}`} external variant="secondary" block iconEnd={<IconExternal size={18} />}>
          {t('actions.publicPage')}
        </ButtonLink>
      )}
    </div>
  );
}
