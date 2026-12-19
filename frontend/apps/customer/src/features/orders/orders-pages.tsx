'use client';

// /orders and /orders/[orderId] (Nati's pages, extended for FE-029, FE-023 and FE-017): every order with its money
// state, then one order's live progress, items, stamp, an optional review, refunds, payment wording, help and "Order again".
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { use, useEffect, useMemo, useRef, useState } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError, type Page } from '@/core/api';
import { demoText } from '@/core/demo-text';
import { cleanName } from '@/core/format';
import { businessPhoto, photoUrl, productPhoto } from '@/core/photos';
import { useSession } from '@/core/session';
import { ICON_FLIP_RTL, IconCheckCircle, IconChevronRight, IconReceipt } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { usePoll } from '@/core/use-poll';
import { ReorderButton } from '@/features/checkout';
import { BoxOrderBanner, BoxOrderRow, foldBoxOrders } from '@/features/box';
import { MyBookingsSection } from '@/features/harvest';
import { businessName, localName, useLocations, variantLabel, type Product } from '@/features/discovery';
import { BackLink, ErrorNote, Skeletons, StampOutcome, displayName, stampJustAwarded, useMerchant } from '@/features/pay';
import { OrderReview, RateYourVisitPill } from '@/features/reviews';
import { HelpRequest } from '@/features/support';
import { ordersCopy } from './copy';
import { OrderHelp } from './order-help';
import { OrderProgress } from './order-progress';
import o from './orders.module.css';
import { useOrderLabels } from './payment-label';
import { RefundHistory, showsRefunds } from './refund-history';
import { ORDER_DONE, STAMP_SETTLED, type Order, type Receipt } from './types';

function useBusinesses() {
  const { locations } = useLocations();
  return useMemo(() => new Map((locations ?? []).map((l) => [l.business.id, l])), [locations]);
}

function SignInFirst({ next }: { next: string }) {
  const t = useT(ordersCopy);
  return (
    <div className={`${u.narrow} ${u.stack}`}>
      <h1 className={u.display}>{t('title')}</h1>
      <p className={u.muted}>{t('signInBody')}</p>
      <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(next)}`}>
        {t('ui.signIn')}
      </Link>
    </div>
  );
}

const PAGE_SIZE = 20;

export function OrdersPage() {
  const t = useT(ordersCopy);
  const { locale } = useLocale();
  const { me, checking } = useSession();
  const first = useApi<Page<Order>>(me ? `/me/orders?limit=${PAGE_SIZE}` : null);
  const [older, setOlder] = useState<{ items: Order[]; cursor: string | null } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<unknown>(null);
  const businesses = useBusinesses();

  if (!checking && !me) return <SignInFirst next="/orders" />;

  const seen = new Set<string>();
  const orders = [...(first.data?.data ?? []), ...(older?.items ?? [])].filter((x) => !seen.has(x.id) && Boolean(seen.add(x.id)));
  const cursor = older ? older.cursor : (first.data?.page?.nextCursor ?? null);

  async function showOlder() {
    if (!cursor || loadingOlder) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const res = await api.get<Page<Order>>(`/me/orders?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(cursor)}`);
      setOlder((prev) => ({ items: [...(prev?.items ?? []), ...res.data], cursor: res.page?.nextCursor ?? null }));
    } catch (err) {
      setOlderError(err);
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <div className={`${u.narrow} ${u.stack}`}>
      <h1 className={u.display}>{t('title')}</h1>
      <MyBookingsSection />
      {first.error && <ErrorNote error={first.error} onRetry={first.reload} />}
      {(first.loading || checking) && !first.data && <Skeletons heights={[92, 92, 92]} label={t('loading')} />}
      {first.data?.data.length === 0 && (
        <div className={o.empty}>
          <span className={o.emptyIcon}>
            <IconReceipt size={26} />
          </span>
          <h2 className={u.h2}>{t('emptyTitle')}</h2>
          <p className={u.muted}>{t('emptyBody')}</p>
          <Link className={u.btn} href="/">
            {t('emptyAction')}
          </Link>
        </div>
      )}
      {orders.length > 0 && (
        <ul className={o.list}>
          {foldBoxOrders(orders).map((row) => {
            // The shop parts of one Liwa Box fold into a single row (cust-commerce's BoxOrderRow).
            if (row.kind === 'box') {
              return (
                <li key={`box-${row.groupId}`}>
                  <BoxOrderRow group={row} />
                </li>
              );
            }
            const loc = businesses.get(row.order.businessId);
            return (
              <li key={row.order.id}>
                <OrderRow order={row.order} name={loc ? businessName(loc.business, locale) : t('someBusiness')} photo={photoUrl(businessPhoto(loc?.business), 'sm')} />
              </li>
            );
          })}
        </ul>
      )}
      {olderError ? <ErrorNote error={olderError} onRetry={() => void showOlder()} /> : null}
      {cursor && (
        <button type="button" className={`${u.textButton} ${o.more}`} disabled={loadingOlder} aria-busy={loadingOlder || undefined} onClick={() => void showOlder()}>
          {loadingOlder ? t('loadingOlder') : t('showOlder')}
        </button>
      )}
    </div>
  );
}

function OrderRow({ order, name, photo }: { order: Order; name: string; photo: string }) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const labels = useOrderLabels();
  const moving = order.status === 'READY' || order.status === 'SHIPPED';
  return (
    <Link href={`/orders/${order.id}`} className={o.row}>
      {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
      <img className={o.rowPhoto} src={photo} alt="" />
      <span className={o.rowText}>
        <span className={o.rowName} dir="auto">
          {name}
        </span>
        <span className={`${u.caption} ${u.muted}`}>
          {t('rowCaption', { channel: labels.channel(order.channel), reference: '' })}
          <bdi dir="ltr" style={{ whiteSpace: 'nowrap' }}>{order.reference}</bdi>
          {moving ? ` · ${labels.status(order.status)}` : ''}
        </span>
        <span className={o.badges}>
          <span className={`${u.pill} ${order.status === 'COMPLETED' ? u.pillGreen : ''}`}>{labels.status(order.status)}</span>
          {order.financialStatus && order.financialStatus !== 'PAID' && <span className={u.pill}>{labels.financial(order.financialStatus)}</span>}
          <RateYourVisitPill order={order} />
        </span>
      </span>
      <span className={o.rowEnd}>
        <span className={u.tabular}>{f.money(order.money.totalMinor)}</span>
        <IconChevronRight size={18} className={ICON_FLIP_RTL} />
      </span>
    </Link>
  );
}

type OrderSnap = { order: Order } | { missing: true };

export function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = use(params);
  const placed = useSearchParams().get('placed') === '1';
  const { me, checking } = useSession();
  if (!checking && !me) return <SignInFirst next={`/orders/${orderId}`} />;
  return <OrderDetail key={orderId} orderId={orderId} placed={placed} enabled={Boolean(me)} />;
}

function OrderDetail({ orderId, placed, enabled }: { orderId: string; placed: boolean; enabled: boolean }) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const labels = useOrderLabels();

  // Live until the order is done and its stamp settled (the merchant's handover, a refund, a delivery update).
  const poll = usePoll<OrderSnap>(
    async (signal) => {
      try {
        return { order: (await api.get<{ data: Order }>(`/orders/${encodeURIComponent(orderId)}`, { signal })).data };
      } catch (err) {
        if (err instanceof ApiError && (err.status === 404 || err.status === 403)) return { missing: true };
        throw err;
      }
    },
    {
      enabled,
      key: orderId,
      intervalMs: 15_000,
      until: (snap) => 'missing' in snap || (ORDER_DONE.has(snap.order.status) && STAMP_SETTLED.has(snap.order.stampStatus ?? 'INELIGIBLE')),
    },
  );
  const data = poll.data && 'order' in poll.data ? poll.data.order : undefined;
  const missing = Boolean(poll.data && 'missing' in poll.data);

  const receipt = useApi<{ data: Receipt }>(enabled ? `/orders/${encodeURIComponent(orderId)}/receipt` : null);
  const reloadReceipt = receipt.reload;
  const orderState = data ? `${data.status}:${data.financialStatus}` : null;
  const lastState = useRef<string | null>(null);
  // Refunds and handovers change the receipt: read it again when the order's status or money moves.
  useEffect(() => {
    if (!orderState) return;
    if (lastState.current && lastState.current !== orderState) reloadReceipt();
    lastState.current = orderState;
  }, [orderState, reloadReceipt]);

  const r = receipt.data?.data;
  const merchant = useMerchant(data?.businessId);
  const name = r?.seller ? displayName(r.seller.name, locale) : merchant.name;
  // The order keeps the item names as sold (English for the demo shops): Arabic readers get the shop's own Arabic names.
  const catalog = useApi<Page<Product>>(locale === 'ar' && data?.businessId ? `/businesses/${encodeURIComponent(data.businessId)}/products?limit=50` : null);
  const lineName = useMemo(() => {
    const names = new Map<string, string>();
    for (const p of catalog.data?.data ?? []) {
      const pname = localName(p.name, locale);
      for (const v of p.variants) {
        const label = variantLabel(pname, { ...v, label: demoText(v.label, locale) }, () => '');
        names.set(v.id, label ? `${pname} — ${label}` : pname);
      }
    }
    return (l: { name: string; variantId?: string }) => (l.variantId && names.get(l.variantId)) || cleanName(l.name);
  }, [catalog.data, locale]);

  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    if (!data?.stampStatus) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage once the server answered
    if (stampJustAwarded(data.id, data.stampStatus)) setIsNew(true);
  }, [data?.id, data?.stampStatus]);

  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/orders" label={t('back')} />

      {missing && (
        <>
          <h1 className={u.title}>{t('notFound')}</h1>
          <Link className={`${u.btn} ${u.btnSecondary}`} href="/orders" style={{ justifySelf: 'start' }}>
            {t('back')}
          </Link>
        </>
      )}
      {!data && !missing && (poll.error ? <ErrorNote error={poll.error} onRetry={poll.refresh} /> : <Skeletons heights={[72, 160, 220]} label={t('loadingOrder')} />)}

      {data && (
        <>
          {placed ? (
            <div className={o.success} role="status">
              <span className={o.successIcon}>
                <IconCheckCircle size={30} />
              </span>
              <h1 className={u.title}>{t('placedTitle')}</h1>
              {/* The pickup note or the address itself is in the progress card below. */}
              <p className={u.muted}>{t(data.fulfillment?.mode === 'MERCHANT_DELIVERY' ? 'placedDelivery' : 'placedBody', { name: name || t('theMerchant') })}</p>
            </div>
          ) : (
            <div className={u.stack} style={{ gap: '0.2rem' }}>
              <h1 className={u.title} dir="auto">
                {name || t('yourOrder')}
              </h1>
              <p className={u.muted}>
                {t('rowCaption', { channel: labels.channel(data.channel), reference: '' })}
                <bdi dir="ltr">{data.reference}</bdi>
              </p>
            </div>
          )}

          <OrderProgress order={data} banner={<BoxOrderBanner order={data} />} />

          <section className={`${u.card} ${u.cardPad}`} aria-label={t('items')}>
            <ul className={u.lines}>
              {data.lines.map((l) => (
                <li key={l.id} className={u.lineItem}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
                  <img className={u.thumb} src={photoUrl(productPhoto(l.name), 'sm')} alt="" />
                  <span className={u.stack} style={{ gap: 0, minWidth: 0 }}>
                    <span style={{ fontWeight: 500 }} dir="auto">
                      {lineName(l)}
                    </span>
                    <span className={`${u.caption} ${u.muted}`}>{t('quantity', { count: l.quantity })}</span>
                  </span>
                  <span className={u.tabular}>{f.money(l.unitPriceMinor * l.quantity)}</span>
                </li>
              ))}
            </ul>
            <MoneyRows money={data.money} />
            <div className={u.total}>
              <span>{data.financialStatus === 'PAID' ? t('totalPaid') : t('total')}</span>
              <span className={u.totalAmount}>{f.money(data.money.totalMinor)}</span>
            </div>
          </section>

          <StampOutcome stampStatus={data.stampStatus} merchant={{ ...merchant, name: name || merchant.name }} channel={data.channel} when={data.createdAt} isNew={isNew} />

          {/* Optional, never a condition for the receipt or the stamp (cust-social): the form when the order can be
              reviewed, "Your review" once posted, a quiet "after you collect" line before COMPLETED, nothing if cancelled. */}
          <OrderReview order={data} businessName={name || t('theMerchant')} onChanged={poll.refresh} />

          {showsRefunds(data, r?.refunds ?? []) && <RefundHistory order={data} refunds={r?.refunds ?? []} />}

          <dl className={o.meta}>
            <div>
              <dt>{t('meta.reference')}</dt>
              <dd>
                <bdi dir="ltr">{data.reference}</bdi>
              </dd>
            </div>
            <div>
              <dt>{t('meta.payment')}</dt>
              <dd>{labels.payment(data, r?.paymentMethod)}</dd>
            </div>
            {data.fulfillment && (
              <div>
                <dt>{data.fulfillment.mode === 'PICKUP' ? t('meta.pickup') : data.fulfillment.mode === 'HANDOVER' ? t('meta.handover') : t('meta.delivery')}</dt>
                <dd>{labels.fulfillment(data.fulfillment.status)}</dd>
              </div>
            )}
            {r?.issuedAt && (
              <div>
                <dt>{t('meta.receiptIssued')}</dt>
                <dd>{f.dateTime(r.issuedAt)}</dd>
              </div>
            )}
          </dl>

          <OrderHelp order={data} seller={r?.seller} name={name || t('theMerchant')}>
            <HelpRequest orderId={data.id} />
          </OrderHelp>

          <div className={o.actions}>
            <ReorderButton order={data} className={`${u.btn} ${u.btnSecondary}`} />
            <Link className={`${u.btn} ${u.btnSecondary}`} href="/passport">
              {t('openPassport')}
            </Link>
            <Link className={u.textButton} href="/">
              {t('backToMap')}
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

function MoneyRows({ money }: { money: Order['money'] }) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const rows: Array<[string, number, boolean]> = [
    [t('discount'), money.discountMinor ?? 0, true],
    [t('delivery'), money.deliveryMinor ?? 0, false],
    [t('fee'), money.feeMinor ?? 0, false],
  ];
  const shown = rows.filter(([, v]) => v > 0);
  if (shown.length === 0) return null;
  return (
    <dl className={o.sums}>
      {money.subtotalMinor !== undefined && (
        <div>
          <dt>{t('subtotal')}</dt>
          <dd>{f.money(money.subtotalMinor)}</dd>
        </div>
      )}
      {shown.map(([label, value, minus]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{minus ? `−${f.money(value)}` : f.money(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
