'use client';

// /business/[businessId]/sell/[checkoutId] (biz-sell §2.2, FE-015, FE-018): one screen that follows a sale from QR
// to done and survives reloads and a second device. State comes only from GETs (REST polling every 2 s, 5 s after
// three minutes) or from a command's response; a reload never implies "paid". No customer data is ever shown.
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import type { Checkout, ManualSaleResult, OpenedCheckout, Order, PaymentAttempt, ReceiptClaimProof } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import {
  BackLink,
  Button,
  ButtonLink,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Field,
  MoneyText,
  PageHeader,
  QrCode,
  Sheet,
  Skeleton,
  Spinner,
  Textarea,
  toast,
} from '@liwa/ui';
import { IconAlert, IconCheckCircle, IconClock, IconCopy, IconQr, IconShare } from '@liwa/ui/icons';
import { useCountdown, useNow, usePoll } from '@liwa/utils/hooks';
import { api, errorCode, errorStatus, isForbidden, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { NoAccess } from '@/core/shell/no-access';
import {
  ActionError,
  evidenceText,
  isDefinitive,
  isStepUpCancelled,
  shortLineName,
  shortRef,
  StampLine,
  useAdvanceOrder,
  useOrderLabels,
  useStepUp,
} from '@/features/orders';
import { saleCopy } from './copy';
import { deriveSaleState, pollInterval, type SaleState } from './derive-sale-state';
import { ManualPaymentPanel } from './manual-payment-panel';
import { readClaim, readSale, readTender, writeBasket, writeClaim, writeSale, writeTender, type StoredClaim, type StoredSale } from './sale-storage';
import s from './sell.module.css';

type Tone = 'info' | 'success' | 'pending' | 'danger' | 'neutral';
type SaleT = ReturnType<typeof useSaleT>;
const useSaleT = () => useT(saleCopy);
type CancelChip = 'wrongItems' | 'customerLeft' | 'other';
const CANCEL_CHIPS: readonly CancelChip[] = ['wrongItems', 'customerLeft', 'other'];
const CLAIM_REASON = 'Customer asked to save the purchase';
const STOPPED = new Set(['PAID', 'CANCELLED', 'EXPIRED', 'DRAFT']);
const CANCELLABLE: ReadonlySet<SaleState> = new Set(['WAITING_SCAN', 'QR_EXPIRED', 'CUSTOMER_REVIEWING', 'MANUAL_PENDING']);

function newest<T extends { version: number }>(a: T | null | undefined, b: T | null | undefined): T | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return b.version >= a.version ? b : a;
}

/**
 * The polled order unless an action returned a newer version. On a tie the poll wins: the stamp status is read from
 * the passport, not stored on the order, so the stamp landing does not bump the version, and the handover answer
 * ("Stamp is being added") used to stay on screen after the stamp was added.
 */
function latestOrder(polled: Order | null | undefined, fromAction: Order | null | undefined): Order | null {
  if (!polled) return fromAction ?? null;
  if (!fromAction) return polled;
  return fromAction.version > polled.version ? fromAction : polled;
}

export function SalePage({ checkoutId }: { checkoutId: string }) {
  const biz = useBusiness();
  if (!biz.canAny('checkout.read', 'checkout.create')) return <NoAccess kind="section" section="sell" />;
  return <SaleMonitor key={checkoutId} checkoutId={checkoutId} />;
}

function SaleMonitor({ checkoutId }: { checkoutId: string }) {
  const t = useSaleT();
  const f = useFormat();
  const labels = useOrderLabels();
  const biz = useBusiness();
  const { businessId } = biz;
  const router = useRouter();
  const nowTick = useNow();
  const advance = useAdvanceOrder();
  const stepUp = useStepUp();
  const refreshIntent = useIntentKey();
  const cancelIntent = useIntentKey();
  const claimIntent = useIntentKey();

  const [local, setLocal] = useState<StoredSale | null>(() => readSale(checkoutId));
  const [claim, setClaim] = useState<StoredClaim | null>(() => readClaim(checkoutId));
  const [tender, setTender] = useState(() => readTender(checkoutId));
  const [override, setOverride] = useState<Checkout | null>(null);
  const [claimedHint, setClaimedHint] = useState(false);
  const [attempt, setAttempt] = useState<PaymentAttempt | null>(null);
  const [orderOverride, setOrderOverride] = useState<Order | null>(null);
  const [showItems, setShowItems] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [bigQr, setBigQr] = useState(false);
  const [busy, setBusy] = useState<null | 'code' | 'handover' | 'claim'>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelChip, setCancelChip] = useState<CancelChip | null>(null);
  const [cancelText, setCancelText] = useState('');
  const [cancelError, setCancelError] = useState<unknown>(null);
  const [canShare] = useState(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function');

  const base = `/businesses/${businessId}/checkouts/${checkoutId}`;
  const fetchCheckout = async (signal?: AbortSignal) => (await api.get<{ data: Checkout }>(base, { signal })).data;

  const poll = usePoll<Checkout>(fetchCheckout, {
    key: checkoutId,
    intervalMs: ({ elapsedMs }) => pollInterval(elapsedMs),
    enabled: !override || !STOPPED.has(override.status),
    until: (c) => STOPPED.has(c.status),
  });
  const checkout = newest(poll.data, override);

  // The payment attempt: fetched when it appears or changes, and on every version change while payment is pending.
  const attemptId = checkout?.paymentAttemptId;
  const attemptTick = checkout?.status === 'PAYMENT_PENDING' ? checkout.version : 0;
  useEffect(() => {
    if (!attemptId) return;
    const ctrl = new AbortController();
    api.get<{ data: PaymentAttempt }>(`/payment-attempts/${attemptId}`, { signal: ctrl.signal, quiet: true }).then(
      (r) => setAttempt(r.data),
      () => undefined,
    );
    return () => ctrl.abort();
  }, [attemptId, attemptTick]);

  // The order, once paid: polled while waiting for handover or for the stamp (PENDING_SYNC → AWARDED).
  const orderId = checkout?.status === 'PAID' ? checkout.orderIds?.[0] : undefined;
  const orderPoll = usePoll<Order>(async (signal) => (await api.get<{ data: Order }>(`/orders/${orderId}`, { signal })).data, {
    key: orderId,
    enabled: !!orderId,
    intervalMs: 3000,
    maxMs: 5 * 60_000,
    until: (o) => (o.status === 'COMPLETED' || o.status === 'CANCELLED') && o.stampStatus !== 'PENDING_SYNC',
  });
  const order = latestOrder(orderPoll.data, orderOverride);

  const now = nowTick ?? 0;
  const derived: SaleState = deriveSaleState(
    checkout ? { ...checkout, ...(claimedHint ? { payer: { bound: true } } : {}) } : null,
    attempt,
    order,
    { openedVersion: local?.openedVersion, qrExpiresAt: local?.qrExpiresAt },
    now,
  );
  // Paid, but the order can't be read (no orders.read, or it keeps failing): show it as paid, never as pending.
  const paidNoOrder = checkout?.status === 'PAID' && !order && !!orderPoll.error;
  const state: SaleState = paidNoOrder ? 'DONE' : derived;

  const qrCountdown = useCountdown(state === 'WAITING_SCAN' ? local?.qrExpiresAt : null);

  // Keep the screen awake while the customer has to scan (ignored where unsupported).
  const showingQr = state === 'WAITING_SCAN' && !!local;
  useEffect(() => {
    if (!showingQr) return;
    type Lock = { release: () => Promise<void> };
    const wl = (navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<Lock> } }).wakeLock;
    let lock: Lock | null = null;
    let done = false;
    wl?.request('screen').then(
      (l) => {
        if (done) void l.release().catch(() => undefined);
        else lock = l;
      },
      () => undefined,
    );
    return () => {
      done = true;
      void lock?.release().catch(() => undefined);
    };
  }, [showingQr]);

  const reread = async () => {
    const c = await fetchCheckout();
    setOverride((o) => newest(o, c));
    let a: PaymentAttempt | null = null;
    if (c.paymentAttemptId) {
      a = (await api.get<{ data: PaymentAttempt }>(`/payment-attempts/${c.paymentAttemptId}`, { quiet: true })).data;
      setAttempt(a);
    }
    return { checkout: c, attempt: a };
  };

  function onPaid(result: ManualSaleResult, paid: { tenderedMinor: number; changeMinor: number } | null) {
    setOverride((o) => newest(o, result.checkout));
    if (result.receiptClaim) saveClaim(result.receiptClaim);
    if (paid) {
      writeTender(checkoutId, paid.tenderedMinor, paid.changeMinor);
      setTender(paid);
    }
    setManualOpen(false);
  }

  function saveClaim(proof: ReceiptClaimProof) {
    writeClaim(checkoutId, proof);
    setClaim({ claimUrl: proof.claimUrl, claimExpiresAt: proof.claimExpiresAt, receiptReference: proof.receiptReference });
  }

  async function newCode() {
    if (!checkout) return;
    setBusy('code');
    setActionError(null);
    const key = refreshIntent.keyFor({ checkoutId, version: checkout.version });
    try {
      const res = await api.post<{ data: OpenedCheckout }>(`${base}/refresh-link`, undefined, { idempotencyKey: key });
      refreshIntent.reset();
      const next = { checkoutUrl: res.data.checkoutUrl, qrExpiresAt: res.data.qrExpiresAt, openedVersion: res.data.checkout.version };
      writeSale(checkoutId, next);
      setLocal(next);
      setOverride((o) => newest(o, res.data.checkout));
    } catch (err) {
      if (isDefinitive(err)) refreshIntent.reset();
      if (errorCode(err) === 'CHECKOUT_ALREADY_CLAIMED') setClaimedHint(true);
      else setActionError(err);
      poll.refresh();
    } finally {
      setBusy(null);
    }
  }

  const cancelReason = (() => {
    const chip = cancelChip && cancelChip !== 'other' ? t(`cancelChips.${cancelChip}`) : '';
    const text = cancelText.trim();
    return (chip && text ? `${chip}: ${text}` : chip || text).slice(0, 1000);
  })();

  async function confirmCancel() {
    setCancelError(null);
    const body = { reason: cancelReason };
    const key = cancelIntent.keyFor({ checkoutId, ...body });
    try {
      const res = await api.post<{ data: Checkout }>(`/checkouts/${checkoutId}/cancel`, body, { idempotencyKey: key });
      cancelIntent.reset();
      setOverride((o) => newest(o, res.data));
      setCancelOpen(false);
    } catch (err) {
      if (isDefinitive(err)) cancelIntent.reset();
      setCancelError(err);
      poll.refresh();
    }
  }

  async function handedOver() {
    if (!order) return;
    setBusy('handover');
    setActionError(null);
    try {
      const next = await advance(order, 'COMPLETED', { evidence: evidenceText('handover') });
      setOrderOverride(next);
      orderPoll.refresh();
    } catch (err) {
      if (errorStatus(err) === 412 || errorCode(err) === 'INVALID_TRANSITION') orderPoll.refresh();
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  async function createClaim() {
    setBusy('claim');
    setActionError(null);
    const body = { reason: CLAIM_REASON };
    const key = claimIntent.keyFor({ checkoutId, ...body });
    try {
      const res = await stepUp.run(() => api.post<{ data: ReceiptClaimProof }>(`${base}/receipt-claim`, body, { idempotencyKey: key, quiet: true }));
      claimIntent.reset();
      saveClaim(res.data);
    } catch (err) {
      if (!isStepUpCancelled(err)) {
        if (isDefinitive(err)) claimIntent.reset();
        setActionError(err);
      }
    } finally {
      setBusy(null);
    }
  }

  async function copyLink() {
    if (!local) return;
    try {
      await navigator.clipboard.writeText(local.checkoutUrl);
      toast.success(t('copied'));
    } catch {
      // Clipboard blocked: the share button and the QR remain.
    }
  }

  function shareLink() {
    if (!local) return;
    navigator.share?.({ title: t('shareTitle'), url: local.checkoutUrl }).catch(() => undefined);
  }

  function startAgain() {
    if (!checkout) return;
    writeBasket(businessId, {
      branchId: checkout.branchId ?? null,
      offerId: null,
      lines: checkout.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
    });
    router.push(`/${businessId}/sell?review=1`);
  }

  const back = <BackLink href={`/${businessId}/sell`}>{t('back')}</BackLink>;

  // ---------- Not found / forbidden / first load ----------
  if (!checkout) {
    if (poll.error && isForbidden(poll.error)) return <NoAccess kind="section" section="sell" />;
    if (poll.error && errorStatus(poll.error) === 404) {
      return (
        <div className={s.monitor}>
          <PageHeader title={t('notFoundTitle')} back={back} />
          <EmptyState icon={<IconQr size={26} />} title={t('notFoundTitle')} body={t('notFoundBody')} action={<ButtonLink href={`/${businessId}/sell`}>{t('newSale')}</ButtonLink>} />
        </div>
      );
    }
    return (
      <div className={s.monitor} aria-busy="true">
        <PageHeader title={t('title')} back={back} />
        <p className={s.muted} role="status">
          {poll.error ? '' : t('loading')}
        </p>
        {poll.error ? <ErrorState error={poll.error} onRetry={poll.refresh} /> : <Skeleton height={320} radius={24} />}
      </div>
    );
  }

  const branchName =
    (checkout as Checkout & { branchDisplayName?: string | null }).branchDisplayName ?? biz.branches.find((b) => b.id === checkout.branchId)?.name ?? null;
  const total = checkout.money.totalMinor;
  const itemTotal = checkout.lines.reduce((n, l) => n + l.quantity, 0);
  const method = labels.method(attempt?.method ?? order?.paymentMethod);
  const canManual = biz.can('payments.confirm_manual') && checkout.source === 'IN_STORE';
  const canCreate = biz.can('checkout.create');
  const live = !STOPPED.has(checkout.status);
  const stamp = order?.stampStatus ?? (checkout.loyaltyStatus === 'PENDING_PAYMENT' ? null : checkout.loyaltyStatus);

  const banner = bannerFor(paidNoOrder ? 'PAID_HANDOVER' : state, {
    t,
    amount: f.money(total),
    method,
    attemptMethod: attempt?.method,
  });

  const manualPanel = (
    <section className={`${s.panel} ${s.panelStart}`} aria-label={t('manualTitle')}>
      <ManualPaymentPanel checkout={checkout} attempt={attempt} reread={reread} onPaid={onPaid} />
    </section>
  );

  let main: ReactNode = null;
  switch (state) {
    case 'LOADING':
      main = <Skeleton height={240} radius={24} />;
      break;
    case 'DRAFT':
      main = (
        <div className={s.panel}>
          <Button variant="primary" size="l" block onClick={startAgain}>
            {t('backToReview')}
          </Button>
        </div>
      );
      break;
    case 'WAITING_SCAN':
    case 'QR_EXPIRED': {
      const expired = state === 'QR_EXPIRED';
      main = (
        <>
          <div className={s.panel}>
            {local ? (
              <>
                <button
                  type="button"
                  className={`${s.qrButton} ${expired ? s.qrDim : ''}`}
                  onClick={() => !expired && setBigQr(true)}
                  aria-label={t('tapBigger')}
                  disabled={expired}
                >
                  <QrCode value={local.checkoutUrl} size={300} label={t('qrAlt')} className={s.qr} />
                </button>
                {!expired ? (
                  <>
                    <p className={s.muted}>{t('scanHint')}</p>
                    <p className={s.metaLine}>
                      <span>{t('codeValid', { time: qrCountdown.label })}</span>
                      {checkout.reservationExpiresAt && <span>{t('heldUntil', { time: f.time(checkout.reservationExpiresAt) })}</span>}
                    </p>
                    <div className={s.inlineActions}>
                      <Button variant="secondary" size="s" iconStart={<IconCopy size={16} />} onClick={() => void copyLink()}>
                        {t('copyLink')}
                      </Button>
                      {canShare && (
                        <Button variant="secondary" size="s" iconStart={<IconShare size={16} />} onClick={shareLink}>
                          {t('share')}
                        </Button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className={s.muted}>{t('codeExpiredBody')}</p>
                )}
              </>
            ) : (
              <p className={s.muted}>{t('noCodeHere')}</p>
            )}
            {(expired || !local) && canCreate && (
              <Button variant="primary" size="l" block loading={busy === 'code'} onClick={() => void newCode()}>
                {t('newCode')}
              </Button>
            )}
          </div>
          {canManual && !manualOpen && (
            <Button variant="ghost" size="m" onClick={() => setManualOpen(true)}>
              {t('cantScan')}
            </Button>
          )}
          {canManual && manualOpen && manualPanel}
        </>
      );
      break;
    }
    case 'CUSTOMER_REVIEWING':
      main = (
        <>
          <div className={s.panel}>
            <p className={s.spinnerLine}>
              <Spinner size={18} /> {t('waitingChoice')}
            </p>
          </div>
          {canManual && !manualOpen && (
            <Button variant="ghost" size="m" onClick={() => setManualOpen(true)}>
              {t('manualTitle')}
            </Button>
          )}
          {canManual && manualOpen && manualPanel}
        </>
      );
      break;
    case 'MANUAL_PENDING':
      main = canManual ? manualPanel : null;
      break;
    case 'PROVIDER_PENDING':
      main = (
        <div className={s.panel}>
          <p className={s.spinnerLine}>
            <Spinner size={18} /> {t('noCashWhilePending')}
          </p>
        </div>
      );
      break;
    case 'RECONCILIATION':
      main = (
        <div className={s.panel}>
          <p className={s.muted}>{t('reconciliationBody', { id: shortRef(attempt?.id ?? checkout.id) })}</p>
        </div>
      );
      break;
    case 'PAID_HANDOVER':
      main = (
        <div className={s.panel}>
          <p>{t('paidHandover')}</p>
          <StampLine status={stamp} />
        </div>
      );
      break;
    case 'DONE':
      main = (
        <div className={`${s.panel} ${s.panelStart}`}>
          <dl className={s.summary}>
            {order && (
              <div>
                <dt>{t('receiptLabel')}</dt>
                <dd>
                  <bdi dir="ltr" className={s.ref}>
                    {order.reference}
                  </bdi>
                </dd>
              </div>
            )}
            {method && (
              <div>
                <dt>{t('paymentLabel')}</dt>
                <dd>{order ? `${method} · ${labels.assuranceShort(order.assurance)}` : method}</dd>
              </div>
            )}
            {tender && (
              <>
                <div>
                  <dt>{t('receivedLabel')}</dt>
                  <dd>
                    <MoneyText minor={tender.tenderedMinor} />
                  </dd>
                </div>
                <div>
                  <dt>{t('changeLabel')}</dt>
                  <dd>
                    <MoneyText minor={tender.changeMinor} />
                  </dd>
                </div>
              </>
            )}
          </dl>
          <StampLine status={stamp} partialRefund={order?.financialStatus === 'PARTIALLY_REFUNDED'} />
          {stamp === 'UNCLAIMED' && claim && (
            <div className={s.panel}>
              <strong>{t('claimTitle')}</strong>
              <span className={s.qrButton}>
                <QrCode value={claim.claimUrl} size={240} label={t('claimAlt')} className={s.qr} />
              </span>
              <p className={s.muted}>{t('claimHint')}</p>
              <p className={s.metaLine}>{t('claimValid', { date: f.date(claim.claimExpiresAt) })}</p>
            </div>
          )}
          {stamp === 'UNCLAIMED' && !claim && biz.can('receipts.issue_claim') && (
            <Button variant="secondary" size="m" block loading={busy === 'claim'} onClick={() => void createClaim()}>
              {t('createClaim')}
            </Button>
          )}
        </div>
      );
      break;
    case 'CANCELLED':
    case 'EXPIRED':
      main = null;
      break;
  }

  // ---------- Footer actions per state ----------
  let actions: ReactNode = null;
  if (state === 'PAID_HANDOVER') {
    actions = biz.can('orders.fulfill') ? (
      <Button variant="green" size="l" block loading={busy === 'handover'} onClick={() => void handedOver()}>
        {t('handedOver')}
      </Button>
    ) : (
      <p className={s.muted}>{t('askHandover')}</p>
    );
  } else if (state === 'DONE') {
    actions = (
      <>
        <ButtonLink href={`/${businessId}/sell`} variant="primary" size="l" block>
          {t('newSale')}
        </ButtonLink>
        {order && biz.can('orders.read') && (
          <ButtonLink href={`/${businessId}/orders/${order.id}`} variant="secondary" size="m" block>
            {t('viewOrder')}
          </ButtonLink>
        )}
      </>
    );
  } else if (state === 'CANCELLED') {
    actions = (
      <ButtonLink href={`/${businessId}/sell`} variant="primary" size="l" block>
        {t('newSale')}
      </ButtonLink>
    );
  } else if (state === 'EXPIRED') {
    actions = (
      <>
        {canCreate && (
          <Button variant="primary" size="l" block onClick={startAgain}>
            {t('again')}
          </Button>
        )}
        <ButtonLink href={`/${businessId}/sell`} variant="secondary" size="m" block>
          {t('newSale')}
        </ButtonLink>
      </>
    );
  } else if (CANCELLABLE.has(state) && canCreate) {
    actions = (
      <Button variant="ghost" size="m" className={s.dangerText} onClick={() => setCancelOpen(true)}>
        {t('cancel')}
      </Button>
    );
  }

  return (
    <div className={s.monitor} data-action-bar="">
      <PageHeader title={branchName ? t('titleAt', { branch: branchName }) : t('title')} back={back} />

      <div className={s.amountBlock}>
        <span className={s.amount}>
          <MoneyText minor={total} />
        </span>
        <Button variant="ghost" size="s" aria-expanded={showItems} onClick={() => setShowItems((v) => !v)}>
          {showItems ? t('hideItems') : t('showItems')} · {itemTotal}
        </Button>
        {showItems && (
          <ul className={`${s.lines} ${s.panelStart}`}>
            {checkout.lines.map((l) => (
              <li key={l.id} className={s.line}>
                <span className={s.lineName} dir="auto">
                  {shortLineName(l.name)} ×{l.quantity}
                </span>
                <span className={s.linePaid}>
                  <MoneyText minor={l.paidAllocationMinor} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={s.statusBanner} data-tone={banner.tone} role="status" aria-live="polite">
        {banner.icon}
        <span>{banner.text}</span>
      </div>

      {main}

      {actionError ? <ActionError error={actionError} /> : null}

      {live && (
        <p className={s.liveLine}>
          <span className={s.liveDot} data-off={poll.failures >= 3 ? '' : undefined} aria-hidden="true" />
          {poll.failures >= 3 ? t('connectionLost') : poll.updatedAt ? t('live', { time: f.relative(poll.updatedAt, nowTick ?? undefined) }) : t('checking')}
        </p>
      )}

      {actions && <div className={s.actionBar}>{actions}</div>}

      {local && (
        <Sheet open={bigQr && state === 'WAITING_SCAN'} onClose={() => setBigQr(false)} title={f.money(total)} description={t('askScan')} variant="center" size="l">
          <QrCode value={local.checkoutUrl} size={520} label={t('qrAlt')} className={s.qrBig} />
        </Sheet>
      )}

      <ConfirmSheet
        open={cancelOpen}
        onClose={() => {
          setCancelOpen(false);
          setCancelError(null);
        }}
        title={t('cancelTitle')}
        body={state === 'CUSTOMER_REVIEWING' || state === 'MANUAL_PENDING' ? `${t('cancelBody')} ${t('cancelReviewing')}` : t('cancelBody')}
        tone="danger"
        confirmLabel={t('cancelConfirm')}
        cancelLabel={t('keep')}
        confirmDisabled={cancelReason.length < 1}
        onConfirm={confirmCancel}
        error={cancelError ? <ActionError error={cancelError} /> : undefined}
      >
        <div className={s.reasonChips} role="group" aria-label={t('cancelReason')}>
          {CANCEL_CHIPS.map((c) => (
            <button key={c} type="button" className={s.chip} aria-pressed={cancelChip === c} onClick={() => setCancelChip(cancelChip === c ? null : c)}>
              {t(`cancelChips.${c}`)}
            </button>
          ))}
        </div>
        {cancelChip === 'other' && (
          <Field label={t('cancelOther')}>
            <Textarea rows={2} maxLength={900} value={cancelText} onChange={(e) => setCancelText(e.target.value)} />
          </Field>
        )}
      </ConfirmSheet>

      {stepUp.sheet}
    </div>
  );
}

function bannerFor(
  state: SaleState,
  { t, amount, method, attemptMethod }: { t: SaleT; amount: string; method: string; attemptMethod?: string },
): { tone: Tone; text: string; icon: ReactNode } {
  const info = <IconQr size={20} aria-hidden="true" />;
  const clock = <IconClock size={20} aria-hidden="true" />;
  const ok = <IconCheckCircle size={20} aria-hidden="true" />;
  const alert = <IconAlert size={20} aria-hidden="true" />;
  switch (state) {
    case 'WAITING_SCAN':
      return { tone: 'info', text: t('askScan'), icon: info };
    case 'QR_EXPIRED':
      return { tone: 'pending', text: t('codeExpired'), icon: clock };
    case 'CUSTOMER_REVIEWING':
      return { tone: 'info', text: t('reviewing'), icon: info };
    case 'MANUAL_PENDING':
      return { tone: 'pending', text: attemptMethod === 'EXTERNAL_CARD' ? t('payTerminal') : t('payCash'), icon: clock };
    case 'PROVIDER_PENDING':
      return { tone: 'pending', text: attemptMethod === 'DEMO_WALLET' ? t('walletPending') : t('providerPending'), icon: clock };
    case 'RECONCILIATION':
      return { tone: 'pending', text: t('reconciliation'), icon: alert };
    case 'PAID_HANDOVER':
      return { tone: 'success', text: method ? t('paidWith', { amount, method }) : t('paid', { amount }), icon: ok };
    case 'DONE':
      return { tone: 'success', text: t('done'), icon: ok };
    case 'CANCELLED':
      return { tone: 'neutral', text: t('cancelled'), icon: alert };
    case 'EXPIRED':
      return { tone: 'neutral', text: t('expired'), icon: clock };
    case 'DRAFT':
      return { tone: 'neutral', text: t('draft'), icon: info };
    default:
      return { tone: 'neutral', text: t('checking'), icon: <Spinner size={18} /> };
  }
}
