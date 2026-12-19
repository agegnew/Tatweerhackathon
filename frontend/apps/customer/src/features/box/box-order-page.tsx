'use client';

// /box/orders/[orderGroupId]: one paid Liwa Box (FE-037, customer slice). The box's own progress, how to collect it,
// each shop's part (status, passport stamp, receipt link) and what was paid. Refreshes every 20 s while visible
// until the box is collected or has a problem. Buyer only: anyone else gets 404 from the API.
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { use, type CSSProperties } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError } from '@/core/api';
import { businessPhoto, photoUrl } from '@/core/photos';
import { useSession } from '@/core/session';
import { ICON_FLIP_RTL, IconAlert, IconCheck, IconCheckCircle, IconChevronLeft, IconChevronRight, IconRefresh } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { usePoll } from '@/core/use-poll';
import { boxCopy } from './copy';
import { localName, pickupText, useBoxNames } from './data';
import type { BoxChildOrder, Campaign, OrderGroup } from './types';
import b from './box.module.css';

const TERMINAL = new Set(['DELIVERED', 'FAILED', 'RETURNED']);
const PICKUP_STAGES = ['PAID', 'PREPARING', 'READY', 'COLLECTED'] as const;
const DELIVERY_STAGES = ['PAID', 'PREPARING', 'READY', 'SHIPPED', 'DELIVERED'] as const;
const STAGE_OF: Record<string, number> = { PENDING: 0, PREPARING: 1, READY: 2, SHIPPED: 3 };
const CHILD = ['CONFIRMED', 'PREPARING', 'READY', 'SHIPPED', 'COMPLETED', 'CANCELLED'] as const;
const STAMP = ['UNCLAIMED', 'PENDING_PAYMENT', 'PENDING_FULFILLMENT', 'PENDING_SYNC', 'AWARDED', 'INELIGIBLE', 'REVERSED'] as const;
const isChild = (s: string): s is (typeof CHILD)[number] => (CHILD as readonly string[]).includes(s);
const isStamp = (s: string): s is (typeof STAMP)[number] => (STAMP as readonly string[]).includes(s);

function Timeline({ group }: { group: OrderGroup }) {
  const t = useT(boxCopy);
  const pickup = group.fulfillment.mode === 'HUB_PICKUP';
  const stages = pickup ? PICKUP_STAGES : DELIVERY_STAGES;
  const status = group.fulfillment.status;
  const reached = status === 'DELIVERED' ? stages.length - 1 : Math.min(STAGE_OF[status] ?? 0, stages.length - 2);
  return (
    <section aria-labelledby="box-progress">
      <h2 id="box-progress" className={u.srOnly}>
        {t('order.progress')}
      </h2>
      <ol className={b.timeline} style={{ '--stages': stages.length } as CSSProperties}>
        {stages.map((stage, i) => (
          <li key={stage} className={i <= reached ? b.reached : undefined} aria-current={i === reached ? 'step' : undefined}>
            <span className={b.tick} aria-hidden="true">
              {i <= reached && <IconCheck size={12} />}
            </span>
            {t(`order.stages.${stage}`)}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ShopRow({ order, names }: { order: BoxChildOrder; names: ReturnType<typeof useBoxNames> }) {
  const t = useT(boxCopy);
  const name = names.shop(order.businessId);
  const location = names.locations.get(order.businessId);
  const count = order.lines.reduce((n, l) => n + l.quantity, 0);
  const status = isChild(order.status) ? t(`order.childStatus.${order.status}`) : order.status;
  const stamp = order.stampStatus && isStamp(order.stampStatus) ? t(`order.stamp.${order.stampStatus}`) : null;
  return (
    <Link href={`/orders/${order.id}`} className={b.shopRow} aria-label={`${t('order.receiptFor', { name })}: ${status}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
      <img className={b.shopRowPhoto} src={photoUrl(businessPhoto(location?.business), 'sm')} alt="" />
      <span className={b.shopRowText}>
        <span className={b.shopRowName} dir="auto">
          {name || order.reference}
        </span>
        <span className={`${u.caption} ${u.muted}`}>
          {t('order.items', { count })} · <span dir="ltr">{order.reference}</span>
        </span>
        <span className={b.pills}>
          <span className={`${u.pill} ${order.status === 'COMPLETED' ? u.pillGreen : ''} ${order.status === 'CANCELLED' ? b.pillWarn : ''}`}>{status}</span>
          {stamp && <span className={`${u.pill} ${order.stampStatus === 'AWARDED' ? u.pillGreen : ''}`}>{stamp}</span>}
        </span>
      </span>
      <span className={b.shopRowEnd}>
        {t('order.receipt')}
        <IconChevronRight size={18} className={ICON_FLIP_RTL} />
      </span>
    </Link>
  );
}

export function BoxOrderPage({ params }: { params: Promise<{ orderGroupId: string }> }) {
  const { orderGroupId } = use(params);
  const t = useT(boxCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const placed = useSearchParams().get('placed') === '1';
  const { me, checking } = useSession();
  const names = useBoxNames(false);

  const poll = usePoll((signal) => api.get<{ data: OrderGroup }>(`/order-groups/${encodeURIComponent(orderGroupId)}`, { signal }), {
    intervalMs: 20_000,
    enabled: !!me,
    key: orderGroupId,
    until: (res) => TERMINAL.has(res.data.fulfillment.status),
  });
  const group = poll.data?.data.id === orderGroupId ? poll.data.data : undefined;
  const campaign = useApi<{ data: Campaign }>(group ? `/campaigns/${group.campaignId}` : null);
  const campaignName =
    group?.campaignName ?? (campaign.data?.data.id === group?.campaignId ? campaign.data?.data.name : undefined);

  const back = (
    <Link href="/orders" className={b.back}>
      <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
      {t('back.orders')}
    </Link>
  );

  if (!checking && !me) {
    return (
      <div className={b.page}>
        {back}
        <h1 className={u.display}>{t('name')}</h1>
        <p className={u.muted}>{t('order.signIn')}</p>
        <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(`/box/orders/${orderGroupId}`)}`}>
          {t('ui.signIn')}
        </Link>
      </div>
    );
  }

  if (!group && poll.error) {
    const missing = poll.error instanceof ApiError && (poll.error.status === 404 || poll.error.status === 400 || poll.error.status === 403);
    return (
      <div className={b.page}>
        {back}
        <h1 className={u.display}>{t('name')}</h1>
        <div className={`${u.card} ${u.cardPad} ${u.stack}`} role={missing ? undefined : 'alert'}>
          <p>{missing ? t('order.notFound') : t('order.loadFailed')}</p>
          {missing ? (
            <Link className={`${u.btn} ${u.btnSecondary}`} href="/orders" style={{ justifySelf: 'start' }}>
              {t('back.orders')}
            </Link>
          ) : (
            <button type="button" className={`${u.btn} ${u.btnSecondary}`} style={{ justifySelf: 'start' }} onClick={poll.refresh}>
              {t('ui.retry')}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!group) {
    return (
      <div className={b.page} aria-busy="true">
        {back}
        <div className={u.skeleton} style={{ height: 40, width: '60%', borderRadius: 12 }} />
        <div className={u.skeleton} style={{ height: 56, borderRadius: 16 }} />
        {[0, 1, 2].map((i) => (
          <div key={i} className={u.skeleton} style={{ height: 76, borderRadius: 20 }} />
        ))}
        <p className={u.srOnly} role="status">
          {t('ui.loading')}
        </p>
      </div>
    );
  }

  const status = group.fulfillment.status;
  const title = campaignName ? localName(campaignName, locale) : t('name');

  return (
    <div className={b.page}>
      {back}

      {placed ? (
        <div className={b.success}>
          <span className={b.successIcon} aria-hidden="true">
            <IconCheckCircle size={30} />
          </span>
          <h1 className={u.display}>{t('order.paid')}</h1>
          <p className={u.muted}>
            {t('order.reference', { reference: group.reference })}
          </p>
        </div>
      ) : (
        <div className={b.heading}>
          <h1 className={u.display} dir="auto">
            {title}
          </h1>
          <p className={u.muted}>
            {t('order.reference', { reference: group.reference })}
          </p>
        </div>
      )}

      <Timeline group={group} />

      {status === 'FAILED' && (
        <p className={u.error} role="status" style={{ display: 'flex', gap: '0.5rem' }}>
          <IconAlert size={18} />
          {t('order.failed')}
        </p>
      )}
      {status === 'RETURNED' && (
        <p className={u.notice} role="status">
          {t('order.returned')}
        </p>
      )}

      {(group.fulfillment.publicInstructions || group.fulfillment.assignedOperatorDisplayName) && (
        <section className={`${u.card} ${u.cardPad} ${u.stack}`} aria-labelledby="box-collection">
          <div className={u.spread} style={{ alignItems: 'flex-start' }}>
            <h2 id="box-collection" className={u.h3}>
              {t('order.collection')}
            </h2>
            {group.isSimulated && <span className={b.simPill}>{t('rule.simulated')}</span>}
          </div>
          {group.fulfillment.assignedOperatorDisplayName && (
            <p dir="auto">{t('order.operatedBy', { name: pickupText(group.fulfillment.assignedOperatorDisplayName, locale) })}</p>
          )}
          {group.fulfillment.publicInstructions && (
            <p className={`${u.small} ${u.muted}`} dir="auto">
              {pickupText(group.fulfillment.publicInstructions, locale)}
            </p>
          )}
        </section>
      )}

      <section className={u.stack} aria-labelledby="box-shops">
        <h2 id="box-shops" className={u.h3}>
          {t('order.shops')}
        </h2>
        <div className={b.shopRows}>
          {group.orders.map((order) => (
            <ShopRow key={order.id} order={order} names={names} />
          ))}
        </div>
      </section>

      <section className={`${u.card} ${u.cardPad} ${u.stack}`}>
        <div className={b.total}>
          <span>{t('order.totalPaid')}</span>
          <span className={b.totalAmount}>{f.money(group.money.totalMinor)}</span>
        </div>
        {group.isSimulated && <p className={`${u.caption} ${u.muted}`}>{t('order.simulated')}</p>}
      </section>

      <div className={b.actions}>
        <Link className={u.btn} href="/passport">
          {t('order.openPassport')}
        </Link>
        <Link className={`${u.btn} ${u.btnSecondary}`} href="/">
          {t('order.backToMap')}
        </Link>
      </div>

      <div className={b.centerRow}>
        <button type="button" className={u.textButton} onClick={poll.refresh} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
          <IconRefresh size={16} />
          {t('order.refresh')}
        </button>
        {poll.updatedAt !== undefined && (
          <span className={`${u.caption} ${u.muted}`} style={{ alignSelf: 'center', marginInlineStart: '0.75rem' }}>
            {t('order.updated', { time: f.time(poll.updatedAt) })}
          </span>
        )}
      </div>
    </div>
  );
}
