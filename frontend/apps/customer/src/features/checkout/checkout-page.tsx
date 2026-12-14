'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { api, errorMessage, newIdempotencyKey } from '@/core/api';
import { cart, cartEstimateMinor, useCart } from '@/core/cart';
import { cleanName, clock, money } from '@/core/format';
import { photoUrl, productPhoto } from '@/core/photos';
import { useSession } from '@/core/session';
import { IconBag, IconCheck, IconChevronLeft, IconClose } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import c from './checkout.module.css';

interface CheckoutLine {
  id: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
}

interface Checkout {
  id: string;
  status: string;
  lines: CheckoutLine[];
  money: { subtotalMinor: number; discountMinor: number; deliveryMinor: number; feeMinor: number; totalMinor: number };
  version: number;
  reservationExpiresAt?: string;
  orderIds?: string[];
  isSimulated?: boolean;
}

interface Attempt {
  id: string;
  status: string;
  amountMinor: number;
  actionRequired?: string;
}

type Step = 'review' | 'pay' | 'provider' | 'confirming';

const STEPS = [
  { key: 'order', label: 'Order' },
  { key: 'pay', label: 'Pay' },
  { key: 'collect', label: 'Collect' },
];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Progress({ step }: { step: Step }) {
  const at = step === 'review' ? 0 : step === 'confirming' ? 2 : 1;
  return (
    <ol className={c.progress} aria-label="Checkout steps">
      {STEPS.map((s, i) => (
        <li key={s.key} className={i < at ? c.done : i === at ? c.current : undefined} aria-current={i === at ? 'step' : undefined}>
          <span className={c.dot}>{i < at ? <IconCheck size={14} /> : i + 1}</span>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

export function CheckoutPage() {
  const router = useRouter();
  const basket = useCart();
  const { me, checking } = useSession();
  const [step, setStep] = useState<Step>('review');
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One key per intent, reused on retry, so a double submit never places two orders or two payments.
  const orderKey = useRef<string | null>(null);
  const payKey = useRef<{ version: number; key: string } | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const placeOrder = () =>
    run(async () => {
      if (!basket) return;
      orderKey.current ??= newIdempotencyKey();
      const res = await api.post<{ data: { checkout: Checkout } }>(
        '/orders',
        {
          businessId: basket.businessId,
          branchId: basket.branchId,
          lines: basket.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
          fulfillment: phone.trim() ? { mode: 'PICKUP', contactPhone: phone.trim() } : { mode: 'PICKUP' },
        },
        { idempotencyKey: orderKey.current },
      );
      setCheckout(res.data.checkout);
      setStep('pay');
    });

  const startPayment = () =>
    run(async () => {
      if (!checkout) return;
      if (payKey.current?.version !== checkout.version) payKey.current = { version: checkout.version, key: newIdempotencyKey() };
      const res = await api.post<{ data: Attempt }>(
        `/checkouts/${checkout.id}/payment-attempts`,
        { method: 'PROVIDER_CARD', acceptedVersion: checkout.version },
        { idempotencyKey: payKey.current.key },
      );
      setAttempt(res.data);
      setStep('provider');
    });

  const finishPayment = (outcome: 'SUCCEEDED' | 'FAILED') =>
    run(async () => {
      if (!checkout || !attempt) return;
      await api.post(`/demo/payment-simulator/attempts/${attempt.id}/complete`, { outcome });
      setStep('confirming');
      for (let i = 0; i < 20; i++) {
        const res = await api.get<{ data: Checkout }>(`/checkouts/${checkout.id}`);
        const latest = res.data;
        if (latest.status === 'PAID' && latest.orderIds?.[0]) {
          cart.clear();
          router.push(`/orders/${latest.orderIds[0]}?placed=1`);
          return;
        }
        if (outcome === 'FAILED' && latest.version !== checkout.version) {
          setCheckout(latest);
          setAttempt(null);
          setStep('pay');
          throw new Error('The test payment was declined. Nothing was charged. You can try again.');
        }
        await wait(700);
      }
      setStep('pay');
      throw new Error('The payment is taking longer than usual. Check your orders in a minute.');
    }).catch(() => undefined);

  if (!basket || basket.lines.length === 0) {
    if (step === 'confirming') {
      return (
        <div className={u.narrow}>
          <p className={u.notice} role="status">
            <span className={c.spinner} aria-hidden="true" />
            Confirming your payment with the merchant…
          </p>
        </div>
      );
    }
    return (
      <div className={u.narrow}>
        <div className={c.empty}>
          <span className={c.emptyIcon}>
            <IconBag size={28} />
          </span>
          <h1 className={u.title}>Your order is empty</h1>
          <p className={u.muted}>Pick a family business on the map and add what you would like to collect.</p>
          <Link className={u.btn} href="/">
            Explore the map
          </Link>
        </div>
      </div>
    );
  }

  const lines = checkout
    ? checkout.lines.map((l) => ({ key: l.id, name: cleanName(l.name), quantity: l.quantity, totalMinor: l.unitPriceMinor * l.quantity, line: null }))
    : basket.lines.map((l) => ({ key: l.variantId, name: l.productName, quantity: l.quantity, totalMinor: l.unitPriceMinor * l.quantity, line: l }));

  return (
    <div className={u.narrow}>
      <Link href={`/businesses/${basket.businessId}`} className={c.back}>
        <IconChevronLeft size={18} />
        {basket.businessName}
      </Link>
      <div className={u.stack} style={{ gap: '0.25rem' }}>
        <h1 className={u.title}>{checkout ? 'Pay for your order' : 'Your order'}</h1>
        <p className={u.muted}>
          Pickup at {basket.businessName}, {basket.branchName}
        </p>
      </div>

      <Progress step={step} />

      <section className={`${u.card} ${u.cardPad}`} aria-labelledby="summary-title">
        <h2 id="summary-title" className={u.srOnly}>
          {checkout ? 'Your order, priced by the merchant' : 'Your order'}
        </h2>
        <ul className={u.lines}>
          {lines.map((l) => {
            const line = l.line;
            return (
            <li key={l.key} className={u.lineItem}>
              {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
              <img className={u.thumb} src={photoUrl(productPhoto(l.name), 'sm')} alt="" />
              <span className={u.stack} style={{ gap: 0 }}>
                <span style={{ fontWeight: 500 }}>{l.name}</span>
                <span className={`${u.caption} ${u.muted}`}>Quantity {l.quantity}</span>
              </span>
              <span className={c.lineEnd}>
                <span className={u.tabular}>{money(l.totalMinor)}</span>
                {step === 'review' && line && (
                  <button type="button" className={c.remove} onClick={() => cart.setQuantity(basket, line, 0)} aria-label={`Remove ${l.name}`}>
                    <IconClose size={16} />
                  </button>
                )}
              </span>
            </li>
            );
          })}
        </ul>
        <div className={u.total}>
          <span>{checkout ? 'Total to pay' : 'Estimated total'}</span>
          <span className={u.totalAmount}>{money(checkout ? checkout.money.totalMinor : cartEstimateMinor(basket))}</span>
        </div>
        {checkout?.reservationExpiresAt && step !== 'confirming' && (
          <span className={u.hint}>The merchant is holding these items for you until {clock(checkout.reservationExpiresAt)}.</span>
        )}
        {!checkout && <span className={u.hint}>The merchant confirms the price when you place the order.</span>}
      </section>

      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}

      {step === 'review' &&
        (checking ? null : !me ? (
          <section className={`${u.card} ${u.cardPad}`}>
            <p>Sign in to place your order. Your passport stamp is added to your account when you collect it.</p>
            <Link className={`${u.btn} ${u.btnBlock}`} href="/sign-in?next=/checkout">
              Sign in to continue
            </Link>
          </section>
        ) : (
          <form
            className={`${u.card} ${u.cardPad}`}
            onSubmit={(e) => {
              e.preventDefault();
              void placeOrder();
            }}
          >
            <label className={u.field}>
              <span className={u.label}>Phone for the merchant (optional)</span>
              <input className={u.input} type="tel" inputMode="tel" autoComplete="tel" placeholder="05X XXX XXXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <span className={u.hint}>Only shared with this business, so they can reach you about the pickup.</span>
            </label>
            <button className={`${u.btn} ${u.btnBlock}`} type="submit" disabled={busy}>
              {busy ? 'Placing your order…' : 'Place order'}
            </button>
          </form>
        ))}

      {step === 'pay' && checkout && (
        <section className={`${u.card} ${u.cardPad}`}>
          <p>Pay with AirPay. The merchant confirms your order as soon as the payment goes through.</p>
          <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy} onClick={() => void startPayment()}>
            {busy ? 'Starting payment…' : `Pay ${money(checkout.money.totalMinor)}`}
          </button>
        </section>
      )}

      {step === 'provider' && attempt && (
        <section className={c.payment} aria-labelledby="sim-title">
          <div className={c.paymentHead}>
            <span id="sim-title" className={c.airpay}>
              AirPay
            </span>
            <span className={c.testPill}>Test payment</span>
          </div>
          <div className={c.amount}>
            <span className={c.amountLabel}>{basket.businessName}</span>
            <span className={c.amountValue}>{money(attempt.amountMinor)}</span>
          </div>
          <p className={c.paymentNote}>This demo uses the AirPay simulator in place of a card page. Approve to pay, or decline to see what happens when a card is refused. No card is charged.</p>
          <div className={c.paymentActions}>
            <button type="button" className={c.approve} disabled={busy} onClick={() => void finishPayment('SUCCEEDED')}>
              Approve payment
            </button>
            <button type="button" className={c.decline} disabled={busy} onClick={() => void finishPayment('FAILED')}>
              Decline
            </button>
          </div>
        </section>
      )}

      {step === 'confirming' && (
        <p className={u.notice} role="status">
          <span className={c.spinner} aria-hidden="true" />
          Confirming your payment with the merchant…
        </p>
      )}
    </div>
  );
}
