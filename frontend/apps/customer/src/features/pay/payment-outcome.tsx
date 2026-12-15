'use client';

// The outcome of a paid checkout (cust-pay §2.2 "Outcome"): what was paid and how (assurance wording), the reference to
// show at the stall until handover, the stamp, and the receipt. While the handover is pending it polls the order
// (4 s, 2 s while the stamp syncs, up to 15 min while the tab is visible): the merchant's "Handed over" turns the stamp
// AWARDED here, and the stamp card animates once. A guest payer can save the purchase to a passport from here (B3).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { ICON_FLIP_RTL, IconCheckCircle, IconChevronRight } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { usePoll } from '@/core/use-poll';
import { payCopy } from './copy';
import { ActionBar, ErrorNote } from './kit';
import s from './pay.module.css';
import { usePaymentWording } from './payment-wording';
import { SaleLines, type MerchantInfo } from './sale-parts';
import { CLAIM_TOKEN_KEY, extractToken, stampJustAwarded, storeSecret } from './secret';
import { StampOutcome } from './stamp-outcome';
import type { Checkout, PaymentAttempt, ReceiptClaimProof } from './types';

interface OrderView {
  id: string;
  reference: string;
  businessId: string;
  channel: string;
  status: string;
  financialStatus: string;
  assurance: string;
  stampStatus?: string;
  paymentMethod?: string;
  completedAt?: string;
  createdAt?: string;
  version?: number;
  lines: Checkout['lines'];
  money: Checkout['money'];
  fulfillment?: { mode: string; status: string; publicInstructions?: string };
}

interface ReceiptView {
  issuedAt?: string;
  taxLabel?: string;
  seller?: { name: { en?: string; ar?: string } | string };
}

const ORDER_DONE = new Set(['COMPLETED', 'CANCELLED']);
const STAMP_SETTLED = new Set(['AWARDED', 'INELIGIBLE', 'UNCLAIMED', 'REVERSED']);
const FIFTEEN_MIN = 15 * 60_000;

type OrderSnap = { order: OrderView } | { gone: true };

export interface PaymentOutcomeProps {
  checkout: Checkout;
  attempt: PaymentAttempt | null;
  merchant: MerchantInfo;
  /** Signed in and the sale is bound to the account (not a guest session). */
  ownOrder: boolean;
}

export function PaymentOutcome({ checkout, attempt, merchant, ownOrder }: PaymentOutcomeProps) {
  const t = useT(payCopy);
  const f = useFormat();
  const wording = usePaymentWording();
  const orderId = checkout.orderIds?.[0];
  const syncing = useRef(false);

  const poll = usePoll<OrderSnap>(
    async (signal) => {
      try {
        const res = await api.get<{ data: OrderView }>(`/orders/${encodeURIComponent(orderId ?? '')}`, { signal });
        return { order: res.data };
      } catch (err) {
        // A guest loses access once someone saves the receipt to an account: stop asking.
        if (err instanceof ApiError && err.status === 404) return { gone: true };
        throw err;
      }
    },
    {
      enabled: Boolean(orderId),
      key: orderId,
      intervalMs: () => (syncing.current ? 2000 : 4000),
      onData: (snap) => {
        syncing.current = 'order' in snap && snap.order.stampStatus === 'PENDING_SYNC';
      },
      until: (snap) => 'gone' in snap || (ORDER_DONE.has(snap.order.status) && STAMP_SETTLED.has(snap.order.stampStatus ?? '')),
      maxMs: FIFTEEN_MIN,
    },
  );
  const order = poll.data && 'order' in poll.data ? poll.data.order : undefined;
  // Saved to an account (on another device, or by someone this guest gave the code to): this session can't see the
  // order any more, and the checkout's stamp value is from before the save, so no stamp block and no save button.
  const gone = Boolean(poll.data && 'gone' in poll.data);
  const stamp = gone ? undefined : (order?.stampStatus ?? checkout.loyaltyStatus);

  const receipt = useApi<{ data: ReceiptView }>(orderId ? `/orders/${encodeURIComponent(orderId)}/receipt` : null);

  // The stamp animates once: only on the change to AWARDED that this tab saw.
  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    if (!orderId || !order?.stampStatus) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage once the server answered
    if (stampJustAwarded(orderId, order.stampStatus)) setIsNew(true);
  }, [orderId, order?.stampStatus]);

  const amount = f.money(checkout.money.totalMinor);
  const method = attempt?.method ?? order?.paymentMethod;
  const assurance = order?.assurance ?? attempt?.assurance;

  // Only a guest payer gets a save button; a signed-in payer's purchase is already on their account.
  const save = ownOrder ? undefined : <SaveToPassport checkoutId={checkout.id} legacyProof={checkout.receiptClaim ?? attempt?.receiptClaim} />;

  return (
    <>
      <div className={s.successHead} role="status">
        <span className={s.successIcon}>
          <IconCheckCircle size={30} />
        </span>
        <h1 className={u.title}>{t('outcome.paidTitle', { amount, name: merchant.name })}</h1>
        {assurance && <p className={u.muted}>{wording(assurance, method)}</p>}
      </div>

      {orderId && <CollectCard order={order} gone={gone} failing={Boolean(poll.error)} timedOut={poll.stopped === 'timeout'} onCheckAgain={poll.refresh} />}

      <StampOutcome stampStatus={stamp} merchant={merchant} channel={order?.channel ?? 'IN_STORE'} when={order?.createdAt} isNew={isNew} save={save} />

      <details className={`${u.card} ${s.receipt}`}>
        <summary>
          {t('outcome.receipt')}
          <IconChevronRight size={18} className={ICON_FLIP_RTL} />
        </summary>
        <div className={s.receiptBody}>
          <SaleLines lines={order?.lines ?? checkout.lines} money={order?.money ?? checkout.money} label={t('outcome.receipt')} />
          <div className={s.receiptMeta}>
            {order && (
              <span>
                {t('outcome.reference')} <bdi dir="ltr">{order.reference}</bdi>
              </span>
            )}
            {receipt.data?.data.issuedAt && <span>{t('outcome.issued', { date: f.dateTime(receipt.data.data.issuedAt) })}</span>}
            {merchant.name && <span>{t('outcome.soldBy', { name: merchant.name })}</span>}
            {receipt.data?.data.taxLabel && <span>{t('outcome.tax', { label: receipt.data.data.taxLabel })}</span>}
          </div>
        </div>
      </details>

      {stamp === 'AWARDED' ? (
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/passport">
            {t('outcome.openPassport')}
          </Link>
        </ActionBar>
      ) : ownOrder && orderId ? (
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href={`/orders/${orderId}`}>
            {t('outcome.viewOrder')}
          </Link>
        </ActionBar>
      ) : null}

      <div className={s.secondaryActions}>
        {merchant.id && (
          <Link className={u.textButton} href={`/businesses/${merchant.id}`}>
            {t('outcome.visitShop', { name: merchant.name })}
          </Link>
        )}
        <Link className={u.textButton} href="/">
          {t('backToMap')}
        </Link>
      </div>
    </>
  );
}

/** "Collect": the reference to show at the stall until the handover, then "Handed over", or why it can't be shown. */
function CollectCard({ order, gone, failing, timedOut, onCheckAgain }: { order?: OrderView; gone: boolean; failing: boolean; timedOut: boolean; onCheckAgain: () => void }) {
  const t = useT(payCopy);
  const f = useFormat();
  const completed = order?.status === 'COMPLETED';
  const cancelled = order?.status === 'CANCELLED';
  return (
    <section className={`${u.card} ${u.cardPad} ${s.collect}`} aria-labelledby="collect-title">
      <h2 id="collect-title" className={u.h3}>
        {t('outcome.collectTitle')}
      </h2>
      {gone ? (
        <>
          <p className={u.small}>{t('outcome.savedElsewhere')}</p>
          <Link className={`${u.textButton} ${s.tapText}`} href="/orders" style={{ justifySelf: 'start' }}>
            {t('claim.goToOrders')}
          </Link>
        </>
      ) : !order ? (
        failing ? (
          <p className={`${u.small} ${u.muted}`} role="status">
            {t('connection')}
          </p>
        ) : (
          <div className={u.skeleton} style={{ height: 56 }} />
        )
      ) : completed ? (
        <>
          <span className={s.handedOver}>
            <IconCheckCircle size={20} />
            {order.completedAt ? t('outcome.handedOver', { time: f.time(order.completedAt) }) : t('outcome.handedOverNoTime')}
          </span>
          <span className={`${u.small} ${u.muted}`}>
            {t('outcome.reference')} <bdi dir="ltr">{order.reference}</bdi>
          </span>
        </>
      ) : cancelled ? (
        <p className={u.small}>{t('outcome.orderCancelled')}</p>
      ) : (
        <>
          <span className={`${u.small} ${u.muted}`}>{t('outcome.showAtStall')}</span>
          <span className={s.reference} dir="ltr">
            {order.reference}
          </span>
          {timedOut ? (
            <span className={`${u.small} ${u.muted}`}>
              {t('outcome.stopped')}{' '}
              <button type="button" className={`${u.textButton} ${s.tapText}`} onClick={onCheckAgain}>
                {t('outcome.checkAgain')}
              </button>
            </span>
          ) : (
            <span className={`${u.caption} ${u.muted}`}>{t('outcome.live')}</span>
          )}
        </>
      )}
    </section>
  );
}

/**
 * "Save to my passport" for a guest payer (B3, cust-pay §2.2.2): `POST /checkouts/{id}/receipt-claim` hands this session
 * a one-time save code, which goes into this tab's storage (never the URL) before /claim opens. Every new call revokes
 * the previous code, so one key per checkout is kept and reused after a network error or a 5xx (the server replays the
 * same code). Where the API doesn't offer it yet (404/405) the card falls back to asking the merchant for a code.
 */
function SaveToPassport({ checkoutId, legacyProof }: { checkoutId: string; legacyProof?: ReceiptClaimProof }) {
  const t = useT(payCopy);
  const router = useRouter();
  const key = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<'unavailable' | 'alreadySaved' | null>(null);
  const [failure, setFailure] = useState<{ error?: unknown; message?: string; retry?: boolean } | null>(null);

  function open(claimUrl: string | undefined): boolean {
    const token = extractToken(claimUrl);
    if (!token) return false;
    storeSecret(CLAIM_TOKEN_KEY, token);
    router.push('/claim');
    return true;
  }

  async function save() {
    if (busy) return;
    if (legacyProof && open(legacyProof.claimUrl)) return; // an API that already put the code on the checkout
    key.current ??= newIdempotencyKey();
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.post<{ data: ReceiptClaimProof }>(`/checkouts/${encodeURIComponent(checkoutId)}/receipt-claim`, undefined, { idempotencyKey: key.current });
      if (!open(res.data?.claimUrl)) {
        setBusy(false);
        setOutcome('unavailable');
      }
      // On success the page stays busy while /claim opens.
    } catch (err) {
      setBusy(false);
      if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) {
        setFailure({ error: err, retry: true }); // the same key on retry: the same code, nothing revoked
        return;
      }
      key.current = null; // a definite answer: the server issued nothing
      if (err.status === 404 || err.status === 405) setOutcome('unavailable');
      else if (err.code === 'RECEIPT_ALREADY_CLAIMED') setOutcome('alreadySaved');
      else if (err.status === 429) setFailure({ message: t('claim.rateLimited') });
      else setFailure({ error: err });
    }
  }

  if (outcome === 'unavailable') return <p className={`${u.small} ${u.muted}`}>{t('stamp.saveAsk')}</p>;
  if (outcome === 'alreadySaved') {
    return (
      <>
        <p className={u.small}>{t('claim.alreadySaved')}</p>
        <Link className={`${u.textButton} ${s.tapText}`} href="/orders" style={{ justifySelf: 'start' }}>
          {t('claim.goToOrders')}
        </Link>
      </>
    );
  }
  return (
    <>
      <p className={`${u.small} ${u.muted}`}>{t('stamp.saveHint')}</p>
      {failure && <ErrorNote error={failure.error} message={failure.message} onRetry={failure.retry ? () => void save() : undefined} />}
      <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy} aria-busy={busy || undefined} onClick={() => void save()}>
        {busy ? t('stamp.saveOpening') : t('stamp.saveButton')}
      </button>
    </>
  );
}
