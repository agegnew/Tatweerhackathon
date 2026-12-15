'use client';

// One payout statement (biz-money §2.3): order, completion date, status, agreed payout, refund changes, what the shop
// gets, the (inferred) hold reason and "See order". Without orders.read: "Order …ABC123" and no reason.
import { useFormat, useT } from '@liwa/i18n';
import { Ltr, MoneyText, Skeleton, TextLink } from '@liwa/ui';
import { SettlementChip, SimBadge, holdReasonOf, moneyCopy, shortId, type Settlement } from '@/features/money';
import { settleCopy } from './copy';
import { netOf } from './summary';
import type { OrderLookup } from './use-settlements';
import s from './settlements.module.css';

export interface StatementCardProps {
  settlement: Settlement;
  businessId: string;
  canReadOrders: boolean;
  /** undefined while loading (only meaningful with orders.read). */
  lookup: OrderLookup | undefined;
  highlighted?: boolean;
}

export function StatementCard({ settlement: st, businessId, canReadOrders, lookup, highlighted }: StatementCardProps) {
  const t = useT(settleCopy);
  const tm = useT(moneyCopy);
  const fmt = useFormat();
  const order = lookup?.state === 'ok' ? lookup.order : null;
  const loading = canReadOrders && lookup === undefined;
  const takenBack = st.status === 'SIMULATED_PAID' && st.adjustmentMinor < 0;

  return (
    <article className={`${s.card} ${highlighted ? s.highlight : ''}`} aria-labelledby={`st-${st.id}`} id={`statement-${st.orderId}`}>
      <div className={s.head}>
        <div className={s.headMain}>
          <h3 id={`st-${st.id}`} className={s.title}>
            {order ? t('order', { reference: '' }) : null}
            {order ? <Ltr>{order.reference}</Ltr> : loading ? <Skeleton width={150} height={20} /> : tm('orderShort', { id: shortId(st.orderId) })}
          </h3>
          {order && <p className={s.meta}>{order.completedAt ? t('completed', { date: fmt.date(order.completedAt) }) : t('notCompleted')}</p>}
          {canReadOrders && lookup?.state === 'error' && <p className={s.meta}>{t('orderUnknown')}</p>}
        </div>
        <div className={s.chips}>
          <SettlementChip status={st.status} size="s" />
          {st.isSimulated && <SimBadge size="s" />}
        </div>
      </div>

      <dl className={s.money}>
        <div>
          <dt>{t('agreed')}</dt>
          <dd>
            <MoneyText minor={st.amountMinor} />
          </dd>
        </div>
        {st.adjustmentMinor !== 0 && (
          <div className={s.negative}>
            <dt>{takenBack ? t('takenBack') : t('adjust')}</dt>
            <dd>
              <MoneyText minor={st.adjustmentMinor} />
            </dd>
          </div>
        )}
        <div className={s.total}>
          <dt>{t('net')}</dt>
          <dd>
            <MoneyText minor={netOf(st)} />
          </dd>
        </div>
      </dl>

      {st.status === 'HELD' && order && <p className={s.hold}>{t('holdBecause', { reason: tm(`hold.${holdReasonOf(order)}`) })}</p>}

      {canReadOrders && (
        <TextLink href={`/${businessId}/orders/${st.orderId}`} className={s.seeOrder}>
          {t('seeOrder')}
        </TextLink>
      )}
    </article>
  );
}
