'use client';

// "Liwa Box orders" on the Campaigns page (biz-money §2.1): the business's BOX child orders, to-do first. Each row
// opens the order detail (biz-sell), where the BoxChildPanel and the fulfilment buttons live.
import Link from 'next/link';
import { useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { ErrorState, Ltr, SkeletonRows, StatusChip } from '@liwa/ui';
import { ICON_FLIP_RTL, IconChevronRight } from '@liwa/ui/icons';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { ORDER_PRIORITY, SimBadge, fetchBoxOrders, kit, type MerchantOrder } from '@/features/money';
import { campCopy } from './copy';
import s from './campaigns.module.css';

const HUB_MODES = new Set(['HUB_PICKUP', 'HUB_DELIVERY']);

/** Open BOX children the merchant still has to prepare or hand over. */
export const isToDo = (o: Pick<MerchantOrder, 'status'>) => o.status === 'CONFIRMED' || o.status === 'PREPARING';

export function useBoxOrders() {
  const { businessId, can } = useBusiness();
  return useBusinessQuery(
    can('orders.read') ? ['box-orders'] : null,
    async (signal) => {
      const list = await fetchBoxOrders(businessId, signal);
      return [...list].sort((a, b) => ORDER_PRIORITY[a.status] - ORDER_PRIORITY[b.status]);
    },
    { refetchOnFocus: true },
  );
}

export function BoxOrdersList({ query }: { query: ReturnType<typeof useBoxOrders> }) {
  const t = useT(campCopy);
  const fmt = useFormat();
  const { businessId } = useBusiness();
  const [all, setAll] = useState(false);
  const orders = query.data ?? [];
  const shown = all ? orders : orders.slice(0, 8);

  return (
    <section className={s.section} aria-labelledby="box-orders-title">
      <h2 id="box-orders-title" className={s.sectionHead}>
        {t('boxOrders.title')}
        <SimBadge size="s" />
      </h2>
      {query.loading ? (
        <div aria-busy="true">
          <p className="liwa-sr-only" role="status">
            {t('boxOrders.loading')}
          </p>
          <SkeletonRows count={2} height={76} />
        </div>
      ) : query.error ? (
        <ErrorState error={query.error} title={t('boxOrders.failed')} onRetry={query.reload} />
      ) : orders.length === 0 ? (
        <p className={s.cardMeta}>{t('boxOrders.empty')}</p>
      ) : (
        <>
          <ul className={kit.rows}>
            {shown.map((o) => {
              const hub = HUB_MODES.has(o.fulfillment.mode);
              const items = o.lines.reduce((n, l) => n + l.quantity, 0);
              const next =
                !hub && (o.status === 'PREPARING' || o.status === 'READY')
                  ? t(`boxOrders.nextShip.${o.status}`)
                  : t(`boxOrders.next.${o.status}`);
              const payout = typeof o.box?.payoutMinor === 'number' ? o.box.payoutMinor : null;
              return (
                <li key={o.id}>
                  <Link href={`/${businessId}/orders/${o.id}`} className={kit.row}>
                    <span className={kit.rowMain}>
                      <span className={kit.rowTitle}>
                        <Ltr>{o.reference}</Ltr>
                      </span>
                      <span className={kit.rowCaption}>
                        {t('boxOrders.items', { count: items })} · {next}
                        {o.createdAt ? ` · ${fmt.date(o.createdAt, 'short')}` : ''}
                      </span>
                      <span className={kit.rowBadges}>
                        <StatusChip
                          family="Order"
                          value={o.status}
                          label={hub && o.status === 'READY' ? t('boxOrders.handedToHub') : undefined}
                          size="s"
                        />
                        {payout !== null && <span className={kit.rowCaption}>{t('boxOrders.payout', { amount: fmt.money(payout) })}</span>}
                      </span>
                    </span>
                    <span className={kit.rowEnd}>
                      <IconChevronRight size={20} className={ICON_FLIP_RTL} aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {!all && orders.length > shown.length && (
            <button type="button" className={s.linkButton} onClick={() => setAll(true)}>
              {t('boxOrders.showAll', { count: orders.length })}
            </button>
          )}
        </>
      )}
    </section>
  );
}
