'use client';

// The one AirPay panel of the customer app (online orders, the Liwa Box, and cust-pay's /pay through the index).
// It owns the payment calls for a checkout that already exists:
//   E  POST /v1/checkouts/{id}/payment-attempts {method:'PROVIDER_CARD', acceptedVersion}   one key per version
//   F  POST /v1/demo/payment-simulator/attempts/{attemptId}/complete {outcome}               the demo's card page
//   G  GET  /v1/checkouts/{id}                                                               poll until PAID
//   H  GET  /v1/payment-attempts/{attemptId}                                                 resume after a reload
// Success is only ever read from the checkout (status PAID with orderIds), never from the simulator's 201.
// A decline or a cancelled payment brings the checkout back to OPEN with a new version: the parent gets it through
// onChange and the visitor can pay again (a new key, because the version changed).
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { useDescribeError, useFormat, useT } from '@liwa/i18n';
import { api, ApiError } from '@/core/api';
import { useOnline } from '@/core/online';
import u from '@/core/ui/ui.module.css';
import { airpayCopy } from './copy';
import { createIntentKey } from './stored';
import type { Checkout, PaymentAttempt } from './types';
import c from './checkout.module.css';

export type AirPayPhase = 'ready' | 'provider' | 'confirming' | 'stalled';

export interface AirPayPanelProps {
  /** An OPEN or PAYMENT_PENDING checkout (PAID calls onPaid at once). */
  checkout: Checkout;
  /** Who is paid, shown on the AirPay card: the business name, or "Liwa Box". */
  payee: string;
  /** The checkout is PAID (orderIds set). Navigate from here. */
  onPaid: (checkout: Checkout) => void;
  /** The server has a newer state: declined or cancelled payment (OPEN, new version), CANCELLED or EXPIRED. */
  onChange?: (checkout: Checkout) => void;
  /** An attempt already started elsewhere (for example a method picker): the panel opens the AirPay card for it. */
  attempt?: PaymentAttempt;
  /** Follows the panel's phase, e.g. to show "Collect" as the current step while confirming. */
  onPhaseChange?: (phase: AirPayPhase) => void;
  /** Shown under the Pay button while nothing is in flight ("Change order", "Change items"). */
  secondary?: ReactNode;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isOpenAttempt = (a: PaymentAttempt | null | undefined) => !!a && (a.status === 'CREATED' || a.status === 'PENDING');
const isHosted = (a: PaymentAttempt) => a.actionRequired === 'HOSTED_PAYMENT' || (a.actionRequired === undefined && a.method === 'PROVIDER_CARD');

export function AirPayPanel({ checkout, payee, onPaid, onChange, attempt: given, onPhaseChange, secondary }: AirPayPanelProps) {
  const t = useT(airpayCopy);
  const f = useFormat();
  const describe = useDescribeError();
  const online = useOnline();
  const path = usePathname();
  const [phase, setPhaseState] = useState<AirPayPhase>(() =>
    isOpenAttempt(given) ? 'provider' : checkout.status === 'PAYMENT_PENDING' || checkout.status === 'PAID' ? 'confirming' : 'ready',
  );
  const [attempt, setAttempt] = useState<PaymentAttempt | null>(given ?? null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<{ text: string; signIn?: boolean } | null>(null);
  const [payKey] = useState(createIntentKey);
  const alive = useRef(true);
  const cardRef = useRef<HTMLElement>(null);
  const approveRef = useRef<HTMLButtonElement>(null);

  const setPhase = (p: AirPayPhase) => {
    setPhaseState(p);
    onPhaseChange?.(p);
  };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Poll G until the payment has a result. `fromVersion` is the version while the payment was pending. */
  async function confirm(fromVersion: number, outcome?: 'SUCCEEDED' | 'FAILED' | 'CANCELLED') {
    setPhase('confirming');
    setError(null);
    for (let i = 0; i < 30; i++) {
      if (!alive.current) return;
      let latest: Checkout | null = null;
      try {
        latest = (await api.get<{ data: Checkout }>(`/checkouts/${checkout.id}`)).data;
      } catch (err) {
        if (err instanceof ApiError && err.status !== 0 && err.status < 500) {
          setPhase('stalled');
          setError({ text: describe(err)?.title ?? '' });
          return;
        }
        // No answer: keep trying for a while, nothing is charged twice.
      }
      if (!alive.current) return;
      if (latest) {
        if (latest.status === 'PAID' && latest.orderIds?.length) {
          onPaid(latest);
          return;
        }
        if (latest.status === 'CANCELLED' || latest.status === 'EXPIRED') {
          setAttempt(null);
          setPhase('ready');
          onChange?.(latest);
          return;
        }
        if (latest.status === 'OPEN' && latest.version !== fromVersion) {
          setAttempt(null);
          setPhase('ready');
          setNotice(outcome === 'CANCELLED' ? t('cancelled') : t('declined'));
          payKey.reset();
          onChange?.(latest);
          return;
        }
      }
      await wait(i < 12 ? 700 : 1500);
    }
    if (alive.current) setPhase('stalled');
  }

  /**
   * Re-read the checkout and its latest attempt, and show what fits: the AirPay card, the result, or Pay.
   * The caller shows the waiting state first (the panel starts in it when mounted on a pending checkout).
   */
  async function resume() {
    try {
      const latest = (await api.get<{ data: Checkout }>(`/checkouts/${checkout.id}`)).data;
      if (!alive.current) return;
      if (latest.status === 'PAID') return void confirm(latest.version);
      if (latest.status !== 'PAYMENT_PENDING' || !latest.paymentAttemptId) {
        setPhase('ready');
        if (latest.version !== checkout.version || latest.status !== checkout.status) onChange?.(latest);
        return;
      }
      const a = (await api.get<{ data: PaymentAttempt }>(`/payment-attempts/${latest.paymentAttemptId}`)).data;
      if (!alive.current) return;
      if (isOpenAttempt(a) && isHosted(a)) {
        setAttempt(a);
        setPhase('provider');
      } else {
        void confirm(latest.version);
      }
    } catch (err) {
      if (!alive.current) return;
      setPhase('stalled');
      setError({ text: describe(err)?.title ?? '' });
    }
  }

  // Resume on mount: a PAID checkout finishes, a pending one shows its AirPay card again (never a second attempt).
  const onMount = useEffectEvent(() => {
    if (isOpenAttempt(given)) return;
    if (checkout.status === 'PAID' && checkout.orderIds?.length) onPaid(checkout);
    else if (checkout.status === 'PAYMENT_PENDING' || checkout.status === 'PAID') void resume();
  });
  useEffect(() => {
    // Right after this commit, once per checkout (the cleanup also stops a double run under StrictMode).
    const timer = setTimeout(onMount, 0);
    return () => clearTimeout(timer);
  }, [checkout.id]);

  // Bring the AirPay card into view and put the keyboard on Approve.
  useEffect(() => {
    if (phase !== 'provider') return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    cardRef.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    approveRef.current?.focus({ preventScroll: true });
  }, [phase]);

  async function pay() {
    setBusy(true);
    setError(null);
    setNotice('');
    const body = { method: 'PROVIDER_CARD', acceptedVersion: checkout.version };
    try {
      const res = await api.post<{ data: PaymentAttempt }>(`/checkouts/${checkout.id}/payment-attempts`, body, {
        idempotencyKey: payKey.keyFor({ checkoutId: checkout.id, ...body }),
      });
      if (!alive.current) return;
      const a = res.data;
      if (a.status === 'SUCCEEDED') {
        void confirm(checkout.version + 1, 'SUCCEEDED');
      } else if (isOpenAttempt(a)) {
        setAttempt(a);
        setPhase('provider');
      } else {
        payKey.reset();
        setNotice(t('declined'));
      }
    } catch (err) {
      if (alive.current) await payFailed(err);
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function payFailed(err: unknown) {
    if (!(err instanceof ApiError) || err.status === 0) {
      setError({ text: describe(err)?.title ?? '' }); // same key next time: a retry replays, never pays twice
      return;
    }
    if (err.status !== 503) payKey.reset();
    const status = typeof err.details[0]?.status === 'string' ? (err.details[0].status as string) : undefined;
    switch (err.code) {
      case 'CHECKOUT_EXPIRED':
        onChange?.({ ...checkout, status: 'EXPIRED' });
        return;
      case 'PAYMENT_ALREADY_PENDING':
        setPhase('confirming');
        await resume();
        return;
      case 'CHECKOUT_ALREADY_PAID':
        await confirm(checkout.version);
        return;
      case 'CHECKOUT_STATE_CONFLICT':
        if (status === 'PAID') await confirm(checkout.version);
        else if (status === 'CANCELLED' || status === 'EXPIRED') onChange?.({ ...checkout, status });
        else {
          setPhase('confirming');
          await resume();
        }
        return;
      case 'VERSION_CONFLICT': {
        try {
          const latest = (await api.get<{ data: Checkout }>(`/checkouts/${checkout.id}`)).data;
          setNotice(t('totalUpdated'));
          onChange?.(latest);
        } catch (e) {
          setError({ text: describe(e)?.title ?? '' });
        }
        return;
      }
      case 'METHOD_UNAVAILABLE':
        setError({ text: t('methodUnavailable') });
        return;
      case 'PROVIDER_UNAVAILABLE':
        setError({ text: t('providerUnavailable') });
        return;
      case 'RATE_LIMITED':
        setError({ text: t('rateLimited') });
        return;
    }
    if (err.status === 401) setError({ text: t('signInAgain'), signIn: true });
    else setError({ text: describe(err)?.title ?? '' });
  }

  async function complete(outcome: 'SUCCEEDED' | 'FAILED' | 'CANCELLED') {
    if (!attempt) return;
    setBusy(true);
    setError(null);
    const pendingVersion = checkout.status === 'PAYMENT_PENDING' ? checkout.version : checkout.version + 1;
    try {
      await api.post(`/demo/payment-simulator/attempts/${attempt.id}/complete`, { outcome });
    } catch (err) {
      if (!alive.current) return;
      if (err instanceof ApiError && err.code === 'PAYMENT_NOT_STARTED') {
        setBusy(false);
        setError({ text: t('notStarted') });
        return;
      }
      if (err instanceof ApiError && err.status === 404) {
        setBusy(false);
        setError({ text: t('simulatorOff') });
        return;
      }
      // 409: the attempt already has a result. Read it from the checkout like any other outcome.
      if (!(err instanceof ApiError && err.status === 409)) {
        setBusy(false);
        setError({ text: describe(err)?.title ?? '' });
        return;
      }
    }
    if (!alive.current) return;
    setBusy(false);
    await confirm(pendingVersion, outcome);
  }

  const amount = attempt?.amountMinor ?? checkout.money.totalMinor;

  return (
    <div className={c.airpayWrap}>
      {notice && (
        <p className={u.notice} role="status">
          {notice}
        </p>
      )}
      {error && (
        <div className={u.error} role="alert">
          <p>{error.text}</p>
          {error.signIn && (
            <Link className={u.textButton} style={{ color: 'inherit' }} href={`/sign-in?next=${encodeURIComponent(path)}`}>
              {t('ui.signIn')}
            </Link>
          )}
        </div>
      )}
      {!online && phase !== 'confirming' && (
        <p className={u.notice} role="status">
          {t('ui.reconnectToPay')}
        </p>
      )}

      {phase === 'ready' && (
        <>
          <p className={`${u.small} ${u.muted}`}>{t('intro')}</p>
          <div className={c.actionBar}>
            <span className={c.actionBarText}>
              {checkout.reservationExpiresAt ? (
                <span className={`${u.caption} ${u.muted}`}>{t('heldUntil', { time: f.time(checkout.reservationExpiresAt) })}</span>
              ) : null}
              <strong className={u.tabular}>{f.money(checkout.money.totalMinor)}</strong>
            </span>
            <button type="button" className={u.btn} disabled={busy || !online} aria-busy={busy || undefined} onClick={() => void pay()}>
              {busy ? t('starting') : t('pay', { amount: f.money(checkout.money.totalMinor) })}
            </button>
          </div>
          {!busy && secondary}
        </>
      )}

      {phase === 'provider' && attempt && (
        <section ref={cardRef} className={c.payment} aria-labelledby="airpay-title">
          <div className={c.paymentHead}>
            <span id="airpay-title" className={c.airpay}>
              {t('brand')}
            </span>
            <span className={c.testPill}>{t('test')}</span>
          </div>
          <div className={c.amount}>
            <span className={c.amountLabel}>{payee}</span>
            <span className={c.amountValue}>{f.money(amount)}</span>
          </div>
          <p className={c.paymentNote}>{t('note')}</p>
          <div className={c.paymentActions}>
            <button ref={approveRef} type="button" className={c.approve} disabled={busy || !online} onClick={() => void complete('SUCCEEDED')}>
              {t('approve')}
            </button>
            <button type="button" className={c.decline} disabled={busy || !online} onClick={() => void complete('FAILED')}>
              {t('decline')}
            </button>
          </div>
          <button type="button" className={c.cancelPayment} disabled={busy || !online} onClick={() => void complete('CANCELLED')}>
            {t('cancel')}
          </button>
        </section>
      )}

      {phase === 'confirming' && (
        <p className={u.notice} role="status">
          <span className={c.spinner} aria-hidden="true" />
          {attempt ? t('confirming') : t('checking')}
        </p>
      )}

      {phase === 'stalled' && (
        <div className={u.notice} role="status">
          <span className={u.stack} style={{ gap: '0.35rem' }}>
            <span>{t('slow')}</span>
            <button
              type="button"
              className={u.textButton}
              onClick={() => {
                setPhase('confirming');
                void resume();
              }}
            >
              {t('checkAgain')}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}
