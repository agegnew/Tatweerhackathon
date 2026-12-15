'use client';

// /business/[businessId]/orders (biz-sell §2.3, FE-018). Board (default): New · Preparing · Ready · Done · Cancelled,
// drag or tap to move. List: To do · Done · Cancelled · All, newest first, cursor paging, "To do" refreshing every 15 s.
// Both take the branch filter when the member works at more than one location.
// Branch-limited members only ever get their branches (the server filters); the filter is only a convenience.
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Order } from '@liwa/api-client';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, EmptyState, ErrorState, LoadingArea, MoneyText, PageHeader, SegmentedControl, SkeletonRows } from '@liwa/ui';
import { ICON_FLIP_RTL, IconChevronRight, IconReceipt } from '@liwa/ui/icons';
import { api, isForbidden } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { NoAccess } from '@/core/shell/no-access';
import { boardCopy } from './board-copy';
import { ordersCopy } from './copy';
import { ItemLines, shortLineName } from './format';
import { FinancialChip, OrderStatusChip, useOrderLabels } from './labels';
import { OrdersBoard } from './orders-board';
import { ORDER_TABS, parseTab, statusesFor, type OrderTab } from './transitions';
import s from './orders.module.css';

const PAGE_SIZE = 20;
const TODO_REFRESH_MS = 15_000;

interface OrderPage {
  items: Order[];
  nextCursor: string | null;
}

export function OrdersPage() {
  const t = useT(ordersCopy);
  const tb = useT(boardCopy);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const biz = useBusiness();
  const view: 'board' | 'list' = params.get('view') === 'list' ? 'list' : 'board';
  const tab = parseTab(params.get('tab'));
  const branchParam = params.get('branch');
  const branches = biz.branches;
  const branchId = branchParam && branches.some((b) => b.id === branchParam) ? branchParam : null;

  const [extra, setExtra] = useState<{ key: string; items: Order[]; cursor: string | null }>({ key: '', items: [], cursor: null });
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);

  const listKey = `${tab}|${branchId ?? ''}`;
  const first = useBusinessQuery<OrderPage>(
    view === 'list' ? ['orders', tab, branchId] : null,
    async (signal) => {
      const res = await api.get<{ data: Order[]; page?: { nextCursor: string | null } }>(`/businesses/${biz.businessId}/orders`, {
        signal,
        query: { status: statusesFor(tab), branchId: branchId ?? undefined, limit: PAGE_SIZE },
      });
      return { items: res.data, nextCursor: res.page?.nextCursor ?? null };
    },
    { refetchOnFocus: true },
  );

  const extraHere = extra.key === listKey ? extra : { key: listKey, items: [], cursor: null };
  const reloadFirst = first.reload;
  const hasExtra = extraHere.items.length > 0;

  // To do refreshes itself while visible (cheap GET), unless the merchant has paged further down.
  useEffect(() => {
    if (view !== 'list' || tab !== 'todo' || hasExtra) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') reloadFirst();
    }, TODO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [view, tab, hasExtra, reloadFirst]);

  if (first.error && isForbidden(first.error)) return <NoAccess kind="section" section="orders" />;

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const items = [...(first.data?.items ?? []), ...extraHere.items.filter((o) => !first.data?.items.some((x) => x.id === o.id))];
  const cursor = extraHere.items.length > 0 ? extraHere.cursor : (first.data?.nextCursor ?? null);

  async function loadMore() {
    if (!cursor) return;
    setMoreBusy(true);
    setMoreError(null);
    try {
      const res = await api.get<{ data: Order[]; page?: { nextCursor: string | null } }>(`/businesses/${biz.businessId}/orders`, {
        query: { status: statusesFor(tab), branchId: branchId ?? undefined, limit: PAGE_SIZE, cursor },
      });
      setExtra({ key: listKey, items: [...extraHere.items, ...res.data], cursor: res.page?.nextCursor ?? null });
    } catch (err) {
      setMoreError(err);
    } finally {
      setMoreBusy(false);
    }
  }

  return (
    <div className={`${s.page} ${view === 'board' ? s.pageWide : ''}`}>
      <PageHeader
        title={t('title')}
        actions={
          <SegmentedControl<'board' | 'list'>
            label={tb('view.label')}
            value={view}
            onChange={(v) => setParam('view', v === 'board' ? null : v)}
            options={[
              { value: 'board', label: tb('view.board') },
              { value: 'list', label: tb('view.list') },
            ]}
          />
        }
      />

      <div className={s.filters}>
        {view === 'list' && (
          <SegmentedControl<OrderTab>
            label={t('tabsLabel')}
            value={tab}
            onChange={(v) => setParam('tab', v === 'todo' ? null : v)}
            options={ORDER_TABS.map((v) => ({ value: v, label: t(`tabs.${v}`) }))}
          />
        )}
        {branches.length > 1 && (
          <div className={s.chips} role="group" aria-label={t('branchLabel')}>
            <button type="button" className={s.chip} aria-pressed={branchId === null} onClick={() => setParam('branch', null)}>
              {t('allBranches')}
            </button>
            {branches.map((b) => (
              <button key={b.id} type="button" className={s.chip} aria-pressed={branchId === b.id} onClick={() => setParam('branch', b.id)}>
                {b.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {view === 'board' ? (
        <OrdersBoard branchId={branchId} />
      ) : (
        <LoadingArea loading={first.loading} label={t('loading')} fallback={<SkeletonRows count={5} height={88} />}>
          {first.error && !first.data ? (
            <ErrorState error={first.error} title={t('loadFailed')} onRetry={first.reload} />
          ) : items.length === 0 ? (
            <EmptyState icon={<IconReceipt size={26} />} title={t(`empty.${tab}.title`)} body={t(`empty.${tab}.body`)} />
          ) : (
            <>
              <ul className={s.rows}>
                {items.map((o) => (
                  <li key={o.id}>
                    <OrderRow order={o} href={`/${biz.businessId}/orders/${o.id}`} />
                  </li>
                ))}
              </ul>
              {moreError ? <ErrorState error={moreError} onRetry={() => void loadMore()} /> : null}
              {cursor && (
                <Button variant="secondary" className={s.more} loading={moreBusy} onClick={() => void loadMore()}>
                  {t('loadMore')}
                </Button>
              )}
            </>
          )}
        </LoadingArea>
      )}
    </div>
  );
}

/** One full-width tappable order row (also used by Counter → Pickups without the link). */
export function OrderRow({ order, href }: { order: Order; href: string }) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const labels = useOrderLabels();
  const { locale } = useLocale();
  const names = order.lines.map((l) => `${shortLineName(l.name)} ×${l.quantity}`);
  const shown = <ItemLines names={names.slice(0, 2)} locale={locale} />;
  const rest = names.length - 2;
  const when = order.completedAt ?? order.createdAt;
  const method = labels.method(order.paymentMethod);
  return (
    <Link href={href} className={s.row}>
      <span className={s.rowMain}>
        <span className={s.rowTop}>
          <bdi dir="ltr" className={s.ref}>
            {order.reference}
          </bdi>
          <span className={s.amount}>
            <MoneyText minor={order.money.totalMinor} />
          </span>
        </span>
        <span className={s.rowItems} dir="auto">
          {shown}
          {rest > 0 ? ` ${t('moreItems', { count: rest })}` : ''}
        </span>
        <span className={s.badges}>
          <OrderStatusChip order={order} size="s" />
          <FinancialChip status={order.financialStatus} size="s" />
          <span className={s.metaChip}>
            {labels.channel(order)}
            {order.channel === 'ONLINE' ? ` · ${labels.mode(order)}` : ''}
          </span>
          {method && <span className={s.metaChip}>{method}</span>}
          {when && <span className={s.time}>{f.dateTime(when)}</span>}
        </span>
      </span>
      <IconChevronRight size={18} className={`${s.chevron} ${ICON_FLIP_RTL}`} aria-hidden="true" />
    </Link>
  );
}
