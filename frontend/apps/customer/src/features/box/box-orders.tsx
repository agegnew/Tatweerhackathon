'use client';

// Liwa Box pieces for cust-pay's orders pages (they own features/orders/orders-pages.tsx and compose these):
//   - foldBoxOrders(orders) (in fold.ts): the shop parts of one box collapse into a single "Liwa Box" row (there is no
//     GET /me/order-groups; the parts share `orderGroupId`).
//   - <BoxOrderRow group/>: that row, in the same look as the order rows, linking to /box/orders/{groupId}.
//   - <BoxOrderBanner order/>: "Part of your Liwa Box" on a part's order page, linking back to the whole box.
import Link from 'next/link';
import { useFormat, useT } from '@liwa/i18n';
import { photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronRight, IconCube } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { boxCopy } from './copy';
import type { BoxOrderGroupRow } from './fold';
import b from './box.module.css';

const STATUS_KEYS = ['CONFIRMED', 'PREPARING', 'READY', 'SHIPPED', 'COMPLETED', 'CANCELLED'] as const;
type ChildStatus = (typeof STATUS_KEYS)[number];
const isChildStatus = (s: string): s is ChildStatus => (STATUS_KEYS as readonly string[]).includes(s);

export function BoxOrderRow({ group }: { group: BoxOrderGroupRow }) {
  const t = useT(boxCopy);
  const f = useFormat();
  const status = isChildStatus(group.status) ? t(`order.childStatus.${group.status}`) : group.status;
  return (
    <Link href={`/box/orders/${group.groupId}`} className={b.row}>
      {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
      <img className={b.rowPhoto} src={photoUrl('honey', 'sm')} alt="" />
      <span className={b.rowText}>
        <span className={b.rowName}>{t('name')}</span>
        <span className={`${u.caption} ${u.muted}`}>{t('rows.caption', { count: group.orders.length })}</span>
        <span className={b.pills}>
          <span className={`${u.pill} ${group.status === 'COMPLETED' ? u.pillGreen : ''}`}>{status}</span>
        </span>
      </span>
      <span className={b.rowEnd}>
        <span className={u.tabular}>{f.money(group.totalMinor)}</span>
        <IconChevronRight size={18} className={ICON_FLIP_RTL} />
      </span>
    </Link>
  );
}

/** On /orders/[orderId]: renders only for a Liwa Box part (an order with `orderGroupId`). */
export function BoxOrderBanner({ order }: { order: { orderGroupId?: string | null; channel?: string } }) {
  const t = useT(boxCopy);
  if (!order.orderGroupId) return null;
  return (
    <div className={b.banner}>
      <IconCube size={22} />
      <span className={b.bannerText}>
        <strong>{t('rows.partOf')}</strong>
        <span className={u.muted}>{t('rows.partOfBody')}</span>
        <Link className={`${u.link} ${b.bannerLink}`} href={`/box/orders/${order.orderGroupId}`}>
          {t('rows.seeBox')}
        </Link>
      </span>
    </div>
  );
}
