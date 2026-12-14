'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { api, errorMessage, newIdempotencyKey } from '@/core/api';
import { cart, cartEstimateMinor, useCart } from '@/core/cart';
import { money, time } from '@/core/format';
import { useSession } from '@/core/session';
import s from '@/core/ui/site.module.css';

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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
        const c = res.data;
        if (c.status === 'PAID' && c.orderIds?.[0]) {
          cart.clear();
          router.push(`/orders/${c.orderIds[0]}?placed=1`);
          return;
        }
        if (outcome === 'FAILED' && c.version !== checkout.version) {
          setCheckout(c);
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
    if (step === 'confirming') return <div className={s.wrap}><div className={s.narrow}><p className={s.muted}>Confirming your payment…</p></div></div>;
    return (
      <div className={s.wrap}>
        <div className={s.narrow}>
          <h1 className={s.h1}>Your order is empty</h1>
          <p className={s.muted} style={{ margin: 0 }}>
            Pick a family business on the map and add what you would like to collect.
          </p>
          <p style={{ margin: 0 }}>
            <Link className={s.btn} href="/explore">
              Explore the map
            </Link>
          </p>
        </div>
      </div>
    );
  }

  const lines = checkout?.lines ?? null;

  return (
    <div className={s.wrap}>
      <div className={s.narrow}>
        <div style={{ display: 'grid', gap: '0.35rem' }}>
          <h1 className={s.h1}>Check out</h1>
          <p className={s.muted} style={{ margin: 0 }}>
            Pickup from <Link href={`/businesses/${basket.businessId}`}>{basket.businessName}</Link>, {basket.branchName}
          </p>
        </div>

        <section className={s.panel} aria-labelledby="summary-title">
          <h2 id="summary-title" className={s.h3}>
            {checkout ? 'Your order, priced by the merchant' : 'Your order'}
          </h2>
          <ul className={s.lines}>
            {lines
              ? lines.map((l) => (
                  <li key={l.id}>
                    <span>
                      {l.quantity} × {l.name}
                    </span>
                    <span>{money(l.unitPriceMinor * l.quantity)}</span>
                  </li>
                ))
              : basket.lines.map((l) => (
                  <li key={l.variantId}>
                    <span>
                      {l.quantity} × {l.productName}
                    </span>
                    <span style={{ display: 'flex', gap: '0.75rem' }}>
                      {money(l.unitPriceMinor * l.quantity)}
                      {step === 'review' && (
                        <button
                          type="button"
                          className={`${s.linkButton} ${s.small}`}
                          onClick={() => cart.setQuantity(basket, { ...l }, 0)}
                          aria-label={`Remove ${l.productName}`}
                        >
                          Remove
                        </button>
                      )}
                    </span>
                  </li>
                ))}
          </ul>
          <div className={s.total}>
            <span>{checkout ? 'Total to pay' : 'Estimated total'}</span>
            <span>{money(checkout ? checkout.money.totalMinor : cartEstimateMinor(basket))}</span>
          </div>
          {checkout?.reservationExpiresAt && step !== 'confirming' && (
            <span className={s.hint}>The merchant is holding these items for you until {time(checkout.reservationExpiresAt)}.</span>
          )}
        </section>

        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}

        {step === 'review' &&
          (checking ? null : !me ? (
            <section className={s.panel}>
              <p style={{ margin: 0 }}>Sign in to place your order. Your passport stamp is added to your account when you collect it.</p>
              <Link className={`${s.btn} ${s.btnBlock}`} href="/sign-in?next=/checkout">
                Sign in to continue
              </Link>
            </section>
          ) : (
            <form
              className={s.panel}
              onSubmit={(e) => {
                e.preventDefault();
                void placeOrder();
              }}
            >
              <label className={s.field}>
                <span className={s.label}>Phone for the merchant (optional)</span>
                <input className={s.input} type="tel" inputMode="tel" autoComplete="tel" placeholder="05X XXX XXXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
                <span className={s.hint}>Only shared with this business, so they can reach you about the pickup.</span>
              </label>
              <button className={`${s.btn} ${s.btnBlock}`} type="submit" disabled={busy}>
                {busy ? 'Placing your order…' : 'Place order'}
              </button>
            </form>
          ))}

        {step === 'pay' && checkout && (
          <section className={s.panel}>
            <p style={{ margin: 0 }}>Pay securely with AirPay. The order is confirmed with the merchant as soon as the payment goes through.</p>
            <button type="button" className={`${s.btn} ${s.btnBlock}`} disabled={busy} onClick={() => void startPayment()}>
              {busy ? 'Starting payment…' : `Pay ${money(checkout.money.totalMinor)}`}
            </button>
          </section>
        )}

        {step === 'provider' && attempt && (
          <section className={s.simulator} aria-labelledby="sim-title">
            <div className={s.simulatorHead}>
              <span id="sim-title">AirPay test payment</span>
              <span>{money(attempt.amountMinor)}</span>
            </div>
            <p style={{ margin: 0 }}>
              This demo uses the AirPay payment simulator in place of a card page. Approve to complete the payment, or decline
              to see what happens when a card is refused. No card is charged.
            </p>
            <div className={s.actions}>
              <button type="button" className={s.btn} disabled={busy} onClick={() => void finishPayment('SUCCEEDED')}>
                Approve payment
              </button>
              <button type="button" className={`${s.btn} ${s.btnGhost}`} disabled={busy} onClick={() => void finishPayment('FAILED')}>
                Decline
              </button>
            </div>
          </section>
        )}

        {step === 'confirming' && (
          <p className={s.notice} role="status">
            Confirming your payment with the merchant…
          </p>
        )}
      </div>
    </div>
  );
}
