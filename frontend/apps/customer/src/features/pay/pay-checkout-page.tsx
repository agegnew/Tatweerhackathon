'use client';

// /pay/[checkoutId] — choose how to pay, follow the payment, see the outcome, or cancel (FE-016, FE-017, FE-023, FE-038;
// cust-pay §2.2). Only the bound payer can read the checkout; every view comes from the last server answer (one poll
// of the checkout and its latest attempt), never from what this page assumed after a tap.
import Link from 'next/link';
import { use, useEffect, useRef, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { useOnline } from '@/core/online';
import { useSession } from '@/core/session';
import { ICON_FLIP_RTL, IconChevronRight, IconClock, IconInfo } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { usePoll } from '@/core/use-poll';
import { AirPayPanel } from '@/features/checkout';
import { CancelSheet } from './cancel-sheet';
import { payCopy } from './copy';
import { ActionBar, BackLink, ErrorNote, OfflineNote, Skeletons } from './kit';
import { MethodIcon, MethodPicker } from './method-picker';
import { CHECKOUT_DONE, checkoutPollMs, defaultMethod, lastAttemptFailed, methodOptions, payView, type PayView } from './pay-state';
import s from './pay.module.css';
import { PaymentOutcome } from './payment-outcome';
import { MerchantHeader, PaySteps, SaleLines, useMerchant } from './sale-parts';
import { readBoundAs, type BoundAs } from './secret';
import type { Checkout, DemoWallet, PaymentAttempt, PaymentMethod } from './types';

interface Snapshot {
  checkout: Checkout;
  attempt: PaymentAttempt | null;
}

const FINAL_ATTEMPT = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);
const isAbort = (e: unknown) => e instanceof Error && e.name === 'AbortError';

type PayFailure = { error?: unknown; message?: string; retry?: boolean };

export function PayCheckoutPage({ params }: { params: Promise<{ checkoutId: string }> }) {
  const { checkoutId } = use(params);
  return <PayCheckout key={checkoutId} checkoutId={checkoutId} />;
}

function PayCheckout({ checkoutId }: { checkoutId: string }) {
  const t = useT(payCopy);
  const f = useFormat();
  const online = useOnline();
  const { me, checking } = useSession();

  // How this tab bound the sale (gap G3): read once in the browser; without it, a signed-in visitor is assumed bound.
  const [boundAs, setBoundAs] = useState<BoundAs | null | undefined>(undefined);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is only readable in the browser
    setBoundAs(readBoundAs(checkoutId));
  }, [checkoutId]);

  // ---- One poll: the checkout plus its latest attempt (a final attempt is fetched once and reused) ----
  const attemptCache = useRef<PaymentAttempt | null>(null);
  const viewRef = useRef<PayView>('choose');
  const viewSince = useRef(0);
  const poll = usePoll<Snapshot>(
    async (signal) => {
      const checkout = (await api.get<{ data: Checkout }>(`/checkouts/${encodeURIComponent(checkoutId)}`, { signal })).data;
      let attempt: PaymentAttempt | null = null;
      const id = checkout.paymentAttemptId;
      if (id) {
        const cached = attemptCache.current;
        if (cached?.id === id && FINAL_ATTEMPT.has(cached.status)) attempt = cached;
        else {
          try {
            attempt = (await api.get<{ data: PaymentAttempt }>(`/payment-attempts/${encodeURIComponent(id)}`, { signal })).data;
            attemptCache.current = attempt;
          } catch (err) {
            if (isAbort(err)) throw err;
            attempt = null; // "Checking your payment…" until the next answer
          }
        }
      }
      return { checkout, attempt };
    },
    {
      key: checkoutId,
      intervalMs: () => checkoutPollMs(viewRef.current, Date.now() - viewSince.current),
      until: (snap) => CHECKOUT_DONE.has(snap.checkout.status),
      maxMs: 40 * 60_000,
    },
  );
  const notFound = !poll.data && poll.error instanceof ApiError && poll.error.status === 404;
  const checkout = poll.data?.checkout;
  const attempt = poll.data?.attempt ?? null;
  const merchant = useMerchant(checkout?.businessId);

  // ---- Local UI state (never decides success) ----
  const [chooseAgain, setChooseAgain] = useState(false);
  const [picked, setPicked] = useState<PaymentMethod | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [awaitingSince, setAwaitingSince] = useState<number | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [failure, setFailure] = useState<PayFailure | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const payKeys = useRef(new Map<string, string>());

  const view: PayView = checkout ? payView(checkout, attempt, { chooseAgain }) : 'checking';
  useEffect(() => {
    viewRef.current = view;
    viewSince.current = Date.now();
  }, [view]);

  // Keep the phone awake while the merchant counts cash or runs the card machine.
  useEffect(() => {
    if (view !== 'manual') return;
    let lock: { release: () => Promise<void> } | null = null;
    let live = true;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock
      ?.request('screen')
      .then((l) => {
        if (live) lock = l;
        else void l.release().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      void lock?.release().catch(() => undefined);
    };
  }, [view]);

  // ---- Demo wallet: only for a signed-in visitor bound as a user ----
  const walletWanted = Boolean(me) && boundAs !== 'guest' && boundAs !== undefined && !hidden.has('DEMO_WALLET') && view === 'choose' && Boolean(checkout?.allowedMethods.includes('DEMO_WALLET'));
  const wallet = useApi<{ data: DemoWallet }>(walletWanted ? '/me/demo-wallet' : null);
  const walletInfo = { usable: walletWanted && Boolean(wallet.data), balanceMinor: wallet.data?.data.balanceMinor };
  const walletLoading = view === 'choose' && (checking || boundAs === undefined || (walletWanted && wallet.loading && !wallet.data));
  const guestWallet = Boolean(checkout?.allowedMethods.includes('DEMO_WALLET')) && !walletWanted && !hidden.has('DEMO_WALLET') && (boundAs === 'guest' || (!me && !checking));

  const allowed = (checkout?.allowedMethods ?? []).filter((m) => !hidden.has(m));
  const options = checkout ? methodOptions(allowed, checkout.money.totalMinor, walletInfo) : [];
  const usable = (m: PaymentMethod | null) => Boolean(m && options.some((o) => o.method === m && !o.disabled));
  const method: PaymentMethod | null = usable(picked) ? picked : defaultMethod(options);

  // Busy from the tap until the next server answer arrives (then the view follows the server).
  const busy = requesting || (awaitingSince !== null && (poll.updatedAt ?? 0) <= awaitingSince);

  async function pay() {
    if (!checkout || !method || busy || !online) return;
    const intent = `${checkout.id}:${checkout.version}:${method}`;
    const key = payKeys.current.get(intent) ?? newIdempotencyKey();
    payKeys.current.set(intent, key);
    setRequesting(true);
    setFailure(null);
    try {
      await api.post<{ data: PaymentAttempt }>(
        `/checkouts/${encodeURIComponent(checkout.id)}/payment-attempts`,
        { method, acceptedVersion: checkout.version },
        { idempotencyKey: key },
      );
      setChooseAgain(false);
      setAwaitingSince(poll.updatedAt ?? 0);
      poll.refresh();
    } catch (err) {
      payFailed(err, intent, method);
    } finally {
      setRequesting(false);
    }
  }

  function payFailed(err: unknown, intent: string, m: PaymentMethod) {
    if (!(err instanceof ApiError) || err.status === 0) {
      setFailure({ error: err, retry: true }); // the same key on retry: never charged twice
      return;
    }
    if (err.status === 503) {
      setFailure({ message: t('errors.PROVIDER_UNAVAILABLE'), retry: true });
      return;
    }
    payKeys.current.delete(intent); // the server did nothing: the next tap is a new intent
    const d = err.details[0] ?? {};
    switch (err.code) {
      case 'INSUFFICIENT_DEMO_BALANCE': {
        const balance = typeof d.balanceMinor === 'number' ? d.balanceMinor : undefined;
        const required = typeof d.requiredMinor === 'number' ? d.requiredMinor : undefined;
        setFailure({
          message: balance !== undefined && required !== undefined ? t('errors.INSUFFICIENT', { balance: f.money(balance), required: f.money(required) }) : t('errors.INSUFFICIENT_SHORT'),
        });
        wallet.reload();
        return;
      }
      case 'METHOD_UNAVAILABLE':
        setHidden((h) => new Set(h).add(m));
        setFailure({ message: m === 'DEMO_WALLET' ? t('choose.walletGuest') : t('errors.METHOD_UNAVAILABLE') });
        return;
      case 'FEATURE_DISABLED':
        setHidden((h) => new Set(h).add('DEMO_WALLET'));
        setFailure({ message: t('errors.FEATURE_DISABLED') });
        return;
      case 'PAYMENT_ALREADY_PENDING':
        setFailure({ message: t('errors.PAYMENT_ALREADY_PENDING') });
        poll.refresh();
        return;
      case 'CHECKOUT_EXPIRED':
        setFailure({ message: t('errors.CHECKOUT_EXPIRED') });
        poll.refresh();
        return;
      case 'CHECKOUT_ALREADY_PAID':
      case 'CHECKOUT_STATE_CONFLICT':
      case 'VERSION_CONFLICT':
        poll.refresh(); // re-read and render by status; the customer can tap again
        return;
      case 'RATE_LIMITED':
        setFailure({ message: t('errors.RATE_LIMITED') });
        return;
    }
    if (err.status === 404) setFailure({ message: t('notFound') });
    else setFailure({ error: err });
  }

  // ---- Views ----
  const back = me ? <BackLink href="/orders" label={t('back.orders')} /> : <BackLink href="/" label={t('back.explore')} />;

  if (notFound) {
    return (
      <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
        {back}
        <span className={s.neutralIcon} aria-hidden="true">
          <IconInfo size={28} />
        </span>
        <h1 className={u.title}>{t('notFound')}</h1>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/">
            {t('backToMap')}
          </Link>
        </ActionBar>
      </div>
    );
  }

  if (!checkout) {
    return (
      <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
        {back}
        {poll.error ? <ErrorNote error={poll.error} onRetry={poll.refresh} /> : <Skeletons heights={[64, 72, 220]} label={t('loading')} />}
      </div>
    );
  }

  if (view === 'cancelled' || view === 'expired') {
    return (
      <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
        {back}
        <MerchantHeader merchant={merchant} />
        <div className={u.stack} style={{ gap: '0.5rem' }} role="status">
          <span className={s.neutralIcon} aria-hidden="true">
            {view === 'expired' ? <IconClock size={28} /> : <IconInfo size={28} />}
          </span>
          <h1 className={u.title}>{t(`${view}.title`)}</h1>
          <p className={u.muted}>{t(`${view}.body`)}</p>
        </div>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/">
            {t('backToMap')}
          </Link>
        </ActionBar>
      </div>
    );
  }

  if (view === 'paid') {
    return (
      <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
        {back}
        <PaySteps at={2} />
        <PaymentOutcome checkout={checkout} attempt={attempt} merchant={merchant} ownOrder={Boolean(me) && boundAs !== 'guest'} />
      </div>
    );
  }

  const amount = f.money(checkout.money.totalMinor);
  const canCancel = view === 'choose' || view === 'manual';
  const held = checkout.reservationExpiresAt ? t('choose.heldUntil', { time: f.time(checkout.reservationExpiresAt) }) : null;

  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      {back}
      <MerchantHeader merchant={merchant} />
      <div className={u.stack} style={{ gap: '0.35rem' }}>
        <span className={s.amountBig}>{amount}</span>
        {checkout.isSimulated && <span className={`${u.pill} ${s.testPill}`}>{t('testPill')}</span>}
      </div>
      <PaySteps at={1} />

      {poll.failures >= 3 && (
        <p className={u.notice} role="status">
          {t('connection')}
        </p>
      )}

      {view === 'choose' && (
        <>
          {/* Above the methods: right before the pinned Pay bar it sat under the bar on phones. */}
          <SaleDetails checkout={checkout} />
          {lastAttemptFailed(checkout, attempt) && (
            <p className={u.notice} role="status">
              {t('choose.lastFailed')}
            </p>
          )}
          {walletLoading ? (
            <Skeletons heights={[68, 68]} label={t('loading')} />
          ) : options.length > 0 ? (
            <MethodPicker
              options={options}
              value={method}
              onChange={(m) => {
                setPicked(m);
                setFailure(null);
              }}
              walletBalanceMinor={walletInfo.balanceMinor}
              addMoneyHref={walletHref(checkout.id)}
              disabled={busy}
            />
          ) : (
            <p className={u.notice}>{t('errors.METHOD_UNAVAILABLE')}</p>
          )}
          {guestWallet && <p className={`${u.small} ${u.muted}`}>{t('choose.walletGuest')}</p>}
          {held && (
            <p className={s.countdown}>
              <IconClock size={16} />
              {held}
            </p>
          )}
          {failure && <ErrorNote error={failure.error} message={failure.message} onRetry={failure.retry ? () => void pay() : undefined} />}
          <ActionBar note={<OfflineNote online={online} />}>
            <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={!method || busy || !online || walletLoading} aria-busy={busy || undefined} onClick={() => void pay()}>
              {busy ? t('choose.paying') : method ? t(`payButton.${method}`, { amount }) : t('steps.pay')}
            </button>
          </ActionBar>
        </>
      )}

      {view === 'manual' && attempt && (
        <>
          <section className={`${u.card} ${s.waiting}`} aria-labelledby="manual-title">
            <span className={s.pulse} aria-hidden="true">
              <MethodIcon method={attempt.method} size={30} />
            </span>
            <h1 id="manual-title" className={u.h3}>
              {t(attempt.method === 'EXTERNAL_CARD' ? 'manual.EXTERNAL_CARD' : 'manual.CASH', { amount })}
            </h1>
            <p className={s.statusLine} role="status">
              <span className={s.spinner} aria-hidden="true" />
              {t('manual.waiting')}
            </p>
            <p className={`${u.small} ${u.muted}`}>{t('manual.selfUpdating')}</p>
          </section>
          {held && (
            <p className={s.countdown}>
              <IconClock size={16} />
              {held}
            </p>
          )}
        </>
      )}

      {view === 'card' && attempt && (
        <AirPayPanel key={attempt.id} checkout={checkout} payee={merchant.name} attempt={attempt} onPaid={() => poll.refresh()} onChange={() => poll.refresh()} />
      )}

      {view === 'reconciliation' && (
        <p className={u.notice} role="status">
          {t('reconciliation')}
        </p>
      )}

      {view === 'checking' && (
        <p className={`${u.notice} ${s.statusLine}`} role="status">
          <span className={s.spinner} aria-hidden="true" />
          {t('checking')}
        </p>
      )}

      {canCancel && (
        <div className={s.secondaryActions}>
          {view === 'manual' && (
            <button
              type="button"
              className={u.textButton}
              onClick={() => {
                payKeys.current.clear();
                setFailure(null);
                setChooseAgain(true);
              }}
            >
              {t('manual.payAnotherWay')}
            </button>
          )}
          {view === 'choose' && chooseAgain && (
            <button type="button" className={u.textButton} onClick={() => setChooseAgain(false)}>
              {t('manual.keepWaiting')}
            </button>
          )}
          {canCancel && (
            <button type="button" className={u.textButton} disabled={busy} onClick={() => setCancelOpen(true)}>
              {t('choose.cancelPurchase')}
            </button>
          )}
        </div>
      )}

      <CancelSheet
        open={cancelOpen}
        checkoutId={checkout.id}
        onClose={() => setCancelOpen(false)}
        onDone={(c) => {
          if (c) setCancelOpen(false);
          poll.refresh();
        }}
      />
    </div>
  );
}

/** "Add test money" opens the wallet with a way back to this payment (the items stay held meanwhile). */
function walletHref(checkoutId: string): string {
  return `/wallet?back=${encodeURIComponent(`/pay/${checkoutId}`)}`;
}

/** The items, folded away (the customer reviewed them on /pay), for a reload or a second look. */
function SaleDetails({ checkout }: { checkout: Checkout }) {
  const t = useT(payCopy);
  return (
    <details className={`${u.card} ${s.receipt}`}>
      <summary>
        {t('link.itemsLabel')}
        <IconChevronRight size={18} className={ICON_FLIP_RTL} />
      </summary>
      <div className={s.receiptBody}>
        <SaleLines lines={checkout.lines} money={checkout.money} label={t('link.itemsLabel')} />
      </div>
    </details>
  );
}
