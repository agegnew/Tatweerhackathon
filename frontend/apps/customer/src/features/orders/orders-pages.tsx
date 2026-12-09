'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { use, useMemo } from 'react';
import { errorMessage, type Page } from '@/core/api';
import { dateTime, money, orderStatus, stampStatus } from '@/core/format';
import { useSession } from '@/core/session';
import s from '@/core/ui/site.module.css';
import { useApi } from '@/core/use-api';
import { businessName, useLocations } from '@/features/discovery';

interface OrderLine {
  id: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
}

interface Order {
  id: string;
  reference: string;
  businessId: string;
  channel: string;
  status: string;
  financialStatus: string;
  lines: OrderLine[];
  money: { totalMinor: number };
  assurance: string;
  stampStatus?: string;
  fulfillment?: { mode: string; status: string; publicInstructions?: string };
}

function useBusinessNames() {
  const { locations } = useLocations();
  return useMemo(() => new Map((locations ?? []).map((l) => [l.business.id, businessName(l.business)])), [locations]);
}

function SignInFirst({ next }: { next: string }) {
  return (
    <div className={s.wrap}>
      <div className={s.narrow}>
        <h1 className={s.h1}>Your orders</h1>
        <p className={s.muted} style={{ margin: 0 }}>
          Sign in to see your orders and receipts.
        </p>
        <p style={{ margin: 0 }}>
          <Link className={s.btn} href={`/sign-in?next=${encodeURIComponent(next)}`}>
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

const CHANNEL: Record<string, string> = { IN_STORE: 'Bought at the stall', ONLINE: 'Ordered online' };

export function OrdersPage() {
  const { me, checking } = useSession();
  const orders = useApi<Page<Order>>(me ? '/me/orders?limit=50' : null);
  const names = useBusinessNames();

  if (!checking && !me) return <SignInFirst next="/orders" />;

  return (
    <div className={s.wrap}>
      <div className={s.narrow}>
        <h1 className={s.h1}>Your orders</h1>
        {orders.error && <p className={s.error}>{errorMessage(orders.error)}</p>}
        {(orders.loading || checking) && [0, 1].map((i) => <div key={i} className={s.skeleton} style={{ height: 88 }} />)}
        {orders.data?.data.length === 0 && (
          <p className={s.muted} style={{ margin: 0 }}>
            No orders yet. <Link href="/explore">Find a family business on the map</Link> and order ahead for pickup.
          </p>
        )}
        {orders.data?.data.map((o) => (
          <Link key={o.id} href={`/orders/${o.id}`} className={s.orderRow}>
            <strong>{names.get(o.businessId) ?? 'Liwa business'}</strong>
            <strong>{money(o.money.totalMinor)}</strong>
            <span className={`${s.small} ${s.muted}`}>
              {o.reference}, {CHANNEL[o.channel] ?? o.channel}
            </span>
            <span className={s.pill}>{orderStatus(o.status)}</span>
            {o.stampStatus && (
              <span className={`${s.pill} ${s.pillStamp}`} style={{ justifySelf: 'start', marginTop: '0.35rem' }}>
                {stampStatus(o.stampStatus)}
              </span>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
}

export function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = use(params);
  const placed = useSearchParams().get('placed') === '1';
  const { me, checking } = useSession();
  const order = useApi<{ data: Order }>(me ? `/orders/${orderId}` : null);
  const receipt = useApi<{ data: { issuedAt?: string } }>(me ? `/orders/${orderId}/receipt` : null);
  const names = useBusinessNames();

  if (!checking && !me) return <SignInFirst next={`/orders/${orderId}`} />;
  const o = order.data?.data;

  return (
    <div className={s.wrap}>
      <div className={s.narrow}>
        {placed && o && (
          <div className={s.success} role="status">
            <strong>Order placed and paid.</strong> {o.fulfillment?.publicInstructions ?? 'The merchant has your order.'}
          </div>
        )}
        <nav className={s.crumbs} aria-label="Breadcrumb" style={{ padding: 0 }}>
          <Link href="/orders">Your orders</Link>
          <span aria-hidden="true">/</span>
          <span>{o?.reference ?? 'Order'}</span>
        </nav>
        {order.error && <p className={s.error}>{errorMessage(order.error)}</p>}
        {!o && !order.error && <div className={s.skeleton} style={{ height: 320 }} />}
        {o && (
          <>
            <h1 className={s.h1}>{names.get(o.businessId) ?? 'Your order'}</h1>
            <dl className={s.receiptMeta}>
              <div>
                <dt>Reference</dt>
                <dd>{o.reference}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>{orderStatus(o.status)}</dd>
              </div>
              <div>
                <dt>Payment</dt>
                <dd>{o.financialStatus === 'PAID' ? (o.assurance === 'SIMULATED' ? 'Paid (simulated in this demo)' : 'Paid') : orderStatus(o.financialStatus)}</dd>
              </div>
              <div>
                <dt>Passport</dt>
                <dd>{stampStatus(o.stampStatus) || 'No stamp for this order'}</dd>
              </div>
              {o.fulfillment && (
                <div>
                  <dt>{o.fulfillment.mode === 'PICKUP' ? 'Pickup' : 'Delivery'}</dt>
                  <dd>{o.fulfillment.publicInstructions ?? orderStatus(o.fulfillment.status)}</dd>
                </div>
              )}
              {receipt.data?.data.issuedAt && (
                <div>
                  <dt>Receipt issued</dt>
                  <dd>{dateTime(receipt.data.data.issuedAt)}</dd>
                </div>
              )}
            </dl>
            <section className={s.panel} aria-label="Items">
              <ul className={s.lines}>
                {o.lines.map((l) => (
                  <li key={l.id}>
                    <span>
                      {l.quantity} × {l.name}
                    </span>
                    <span>{money(l.unitPriceMinor * l.quantity)}</span>
                  </li>
                ))}
              </ul>
              <div className={s.total}>
                <span>Total paid</span>
                <span>{money(o.money.totalMinor)}</span>
              </div>
            </section>
            <p style={{ margin: 0 }}>
              <Link href="/passport">Open your passport</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
