'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { use, useMemo } from 'react';
import { errorMessage, type Page } from '@/core/api';
import { cleanName, dateTime, dayOfMonth, money, orderStatus, shortDate, stampStatus } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl, productPhoto } from '@/core/photos';
import { useSession } from '@/core/session';
import { IconCheck, IconCheckCircle, IconChevronLeft, IconChevronRight, IconReceipt } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { businessName, useLocations, type Location } from '@/features/discovery';
import { StampCard } from '@/features/passport';
import o from './orders.module.css';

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
  createdAt?: string;
  fulfillment?: { mode: string; status: string; publicInstructions?: string };
}

function useBusinesses() {
  const { locations } = useLocations();
  return useMemo(() => new Map((locations ?? []).map((l) => [l.business.id, l])), [locations]);
}

function SignInFirst({ next }: { next: string }) {
  return (
    <div className={u.narrow}>
      <h1 className={u.display}>Orders</h1>
      <p className={u.muted}>Sign in to see your orders and receipts.</p>
      <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(next)}`}>
        Sign in
      </Link>
    </div>
  );
}

const CHANNEL: Record<string, string> = { IN_STORE: 'Bought at the stall', ONLINE: 'Ordered for pickup' };

export function OrdersPage() {
  const { me, checking } = useSession();
  const orders = useApi<Page<Order>>(me ? '/me/orders?limit=50' : null);
  const businesses = useBusinesses();

  if (!checking && !me) return <SignInFirst next="/orders" />;

  return (
    <div className={u.narrow}>
      <h1 className={u.display}>Orders</h1>
      {orders.error && <p className={u.error}>{errorMessage(orders.error)}</p>}
      {(orders.loading || checking) && [0, 1].map((i) => <div key={i} className={u.skeleton} style={{ height: 92 }} />)}
      {orders.data?.data.length === 0 && (
        <div className={o.empty}>
          <span className={o.emptyIcon}>
            <IconReceipt size={26} />
          </span>
          <h2 className={u.h2}>No orders yet</h2>
          <p className={u.muted}>Order ahead from a family business and collect it at their stall.</p>
          <Link className={u.btn} href="/">
            Find a business on the map
          </Link>
        </div>
      )}
      <ul className={o.list}>
        {orders.data?.data.map((order) => {
          const loc = businesses.get(order.businessId);
          return (
            <li key={order.id}>
              <Link href={`/orders/${order.id}`} className={o.row}>
                {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
                <img className={o.rowPhoto} src={photoUrl(businessPhoto(loc?.business), 'sm')} alt="" />
                <span className={o.rowText}>
                  <span className={o.rowName}>{loc ? businessName(loc.business) : 'Liwa business'}</span>
                  <span className={`${u.caption} ${u.muted}`}>
                    {CHANNEL[order.channel] ?? 'Order'}, {order.reference}
                  </span>
                  <span className={o.badges}>
                    <span className={`${u.pill} ${order.status === 'COMPLETED' ? u.pillGreen : ''}`}>{orderStatus(order.status)}</span>
                  </span>
                </span>
                <span className={o.rowEnd}>
                  <span className={u.tabular}>{money(order.money.totalMinor)}</span>
                  <IconChevronRight size={18} />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const STAGES = [
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'READY', label: 'Ready' },
  { key: 'COMPLETED', label: 'Collected' },
];

function Timeline({ status }: { status: string }) {
  const at = Math.max(0, STAGES.findIndex((s) => s.key === status));
  if (!STAGES.some((s) => s.key === status)) return null;
  return (
    <ol className={o.timeline} aria-label="Order progress">
      {STAGES.map((s, i) => (
        <li key={s.key} className={i <= at ? o.reached : undefined} aria-current={i === at ? 'step' : undefined}>
          <span className={o.tick}>{i <= at ? <IconCheck size={13} /> : null}</span>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

function OrderStamp({ order, loc, loading }: { order: Order; loc: Location | undefined; loading: boolean }) {
  if (!order.stampStatus || order.stampStatus === 'INELIGIBLE') return null;
  if (!loc && loading) return <div className={u.skeleton} style={{ height: 220, borderRadius: 24 }} />;
  const awarded = order.stampStatus === 'AWARDED';
  const when = order.createdAt ?? new Date().toISOString();
  return (
    <section className={u.stack} aria-labelledby="stamp-title">
      <div className={u.spread}>
        <h2 id="stamp-title" className={u.h2}>
          Your stamp
        </h2>
        <span className={`${u.pill} ${awarded ? u.pillGreen : ''}`}>{stampStatus(order.stampStatus)}</span>
      </div>
      <StampCard
        name={loc ? businessName(loc.business) : 'Liwa business'}
        arabic={loc ? businessArabic(loc.business) : undefined}
        photo={businessPhoto(loc?.business)}
        dateLabel={shortDate(when)}
        day={dayOfMonth(when)}
        kind={order.channel === 'ONLINE' ? 'Ordered online' : 'Purchase in person'}
        status={awarded ? undefined : 'Not stamped yet'}
        pending={!awarded}
      />
      {!awarded && <p className={`${u.small} ${u.muted}`}>It turns full colour in your passport when the merchant hands over your order.</p>}
    </section>
  );
}

export function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = use(params);
  const placed = useSearchParams().get('placed') === '1';
  const { me, checking } = useSession();
  const order = useApi<{ data: Order }>(me ? `/orders/${orderId}` : null);
  const receipt = useApi<{ data: { issuedAt?: string } }>(me ? `/orders/${orderId}/receipt` : null);
  const businesses = useBusinesses();

  if (!checking && !me) return <SignInFirst next={`/orders/${orderId}`} />;
  const data = order.data?.data;
  const loc = data ? businesses.get(data.businessId) : undefined;

  return (
    <div className={u.narrow}>
      <Link href="/orders" className={o.back}>
        <IconChevronLeft size={18} />
        Orders
      </Link>

      {order.error && <p className={u.error}>{errorMessage(order.error)}</p>}
      {!data && !order.error && <div className={u.skeleton} style={{ height: 360 }} />}

      {data && (
        <>
          {placed ? (
            <div className={o.success} role="status">
              <span className={o.successIcon}>
                <IconCheckCircle size={30} />
              </span>
              <h1 className={u.title}>Order placed and paid</h1>
              <p className={u.muted}>{data.fulfillment?.publicInstructions ?? `${loc ? businessName(loc.business) : 'The merchant'} has your order. Collect it at the stall.`}</p>
            </div>
          ) : (
            <div className={u.stack} style={{ gap: '0.2rem' }}>
              <h1 className={u.title}>{loc ? businessName(loc.business) : 'Your order'}</h1>
              <p className={u.muted}>
                {CHANNEL[data.channel] ?? 'Order'}, {data.reference}
              </p>
            </div>
          )}

          <Timeline status={data.status} />

          <section className={`${u.card} ${u.cardPad}`} aria-label="Items">
            <ul className={u.lines}>
              {data.lines.map((l) => (
                <li key={l.id} className={u.lineItem}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
                  <img className={u.thumb} src={photoUrl(productPhoto(l.name), 'sm')} alt="" />
                  <span className={u.stack} style={{ gap: 0 }}>
                    <span style={{ fontWeight: 500 }}>{cleanName(l.name)}</span>
                    <span className={`${u.caption} ${u.muted}`}>Quantity {l.quantity}</span>
                  </span>
                  <span className={u.tabular}>{money(l.unitPriceMinor * l.quantity)}</span>
                </li>
              ))}
            </ul>
            <div className={u.total}>
              <span>{data.financialStatus === 'PAID' ? 'Total paid' : 'Total'}</span>
              <span className={u.totalAmount}>{money(data.money.totalMinor)}</span>
            </div>
          </section>

          <OrderStamp order={data} loc={loc} loading={businesses.size === 0} />

          <dl className={o.meta}>
            <div>
              <dt>Reference</dt>
              <dd>{data.reference}</dd>
            </div>
            <div>
              <dt>Payment</dt>
              <dd>{data.financialStatus === 'PAID' ? (data.assurance === 'SIMULATED' ? 'Paid (AirPay simulator)' : 'Paid') : orderStatus(data.financialStatus)}</dd>
            </div>
            {data.fulfillment && (
              <div>
                <dt>{data.fulfillment.mode === 'PICKUP' ? 'Pickup' : 'Delivery'}</dt>
                <dd>{orderStatus(data.fulfillment.status)}</dd>
              </div>
            )}
            {receipt.data?.data.issuedAt && (
              <div>
                <dt>Receipt issued</dt>
                <dd>{dateTime(receipt.data.data.issuedAt)}</dd>
              </div>
            )}
          </dl>

          <div className={u.row}>
            <Link className={`${u.btn} ${u.btnSecondary}`} href="/passport">
              Open your passport
            </Link>
            <Link className={u.textButton} href="/">
              Back to the map
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
