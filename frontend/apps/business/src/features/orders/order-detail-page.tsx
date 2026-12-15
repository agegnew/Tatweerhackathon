'use client';

// /business/[businessId]/orders/[orderId] (biz-sell §2.4, FE-019, FE-020, FE-023): what was bought and paid, how it is
// handed over, the passport stamp, refunds, and the one next step. Every change sends If-Match (the order version)
// and an Idempotency-Key; a 412 refetches and says "This changed on another device", a 409 INVALID_TRANSITION
// refetches and shows the step the server allows. Liwa Box children keep a slot for the Box panel (biz-money).
import { useState, type ReactNode } from 'react';
import type { Order, Receipt, Refund } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import {
  BackLink,
  Banner,
  Button,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingArea,
  MoneyText,
  PageHeader,
  Sheet,
  Skeleton,
  SkeletonRows,
  Textarea,
  TextLink,
  toast,
} from '@liwa/ui';
import { IconReceipt } from '@liwa/ui/icons';
import { api, errorCode, errorStatus, isForbidden } from '@/core/api';
import { useBusiness } from '@/core/business';
import { useQuery } from '@/core/query';
import { NoAccess } from '@/core/shell/no-access';
import { ordersCopy } from './copy';
import { ActionError } from './errors';
import { shortLineName } from './format';
import { HandBackSheet } from './hand-back-sheet';
import { AssuranceChip, FinancialChip, OrderStatusChip, StampLine, useOrderLabels } from './labels';
import { RefundSheet } from './refund-sheet';
import { RefundsCard } from './refunds-card';
import { remainingRefundable } from './refund-math';
import { canCancelOrder, primaryAction, waitingForHub, type OrderAction } from './transitions';
import { evidenceText, useAdvanceOrder } from './use-advance-order';
import p from '@/core/page.module.css';
import s from './orders.module.css';

/** What the Liwa Box panel (or any other area) can render under the order lines. */
export interface OrderDetailSlotContext {
  order: Order;
  businessId: string;
  /** Open the refund sheet, optionally with one line chosen ("Refund the missing item"). */
  openRefund: (lineId?: string) => void;
  /** Open the cancel confirmation ("Cancel your part"). */
  openCancel: () => void;
  /** Re-read the order and receipt. */
  reload: () => void;
}

export interface OrderDetailSlots {
  /** Rendered under the lines (the Box child panel uses it when `order.channel === 'BOX'`). */
  afterLines?: (ctx: OrderDetailSlotContext) => ReactNode;
}

type CancelChip = 'outOfStock' | 'customerAsked' | 'notCollected' | 'other';
const CANCEL_CHIPS: readonly CancelChip[] = ['outOfStock', 'customerAsked', 'notCollected', 'other'];

interface Loaded {
  order: Order;
  receipt: Receipt | null;
}

export function OrderDetailPage({ orderId, slots }: { orderId: string; slots?: OrderDetailSlots }) {
  const t = useT(ordersCopy);
  const biz = useBusiness();
  const { businessId } = biz;

  const q = useQuery<Loaded>(
    `${businessId}|order|${orderId}`,
    async (signal) => {
      const [o, r] = await Promise.allSettled([
        api.get<{ data: Order }>(`/orders/${orderId}`, { signal }),
        api.get<{ data: Receipt }>(`/orders/${orderId}/receipt`, { signal }),
      ]);
      if (o.status === 'rejected') throw o.reason;
      if (o.value.data.businessId !== businessId) throw Object.assign(new Error('not found'), { status: 404 });
      return { order: o.value.data, receipt: r.status === 'fulfilled' ? r.value.data : null };
    },
    { refetchOnFocus: true },
  );

  const back = <BackLink href={`/${businessId}/orders`}>{t('detail.back')}</BackLink>;

  if (q.error && !q.data) {
    if (isForbidden(q.error)) return <NoAccess kind="section" section="orders" />;
    if (errorStatus(q.error) === 404 || (q.error as { status?: number }).status === 404) {
      return (
        <div className={s.detail}>
          <PageHeader title={t('detail.notFoundTitle')} back={back} />
          <EmptyState icon={<IconReceipt size={26} />} title={t('detail.notFoundTitle')} body={t('detail.notFoundBody')} />
        </div>
      );
    }
  }

  return (
    <LoadingArea loading={q.loading} label={t('detail.loading')} fallback={<DetailSkeleton back={back} />}>
      {q.data ? (
        <OrderDetail key={q.data.order.id} data={q.data} back={back} reload={q.reload} setOrder={(order) => q.setData((d) => (d ? { ...d, order } : d))} slots={slots} />
      ) : q.error ? (
        <div className={s.detail}>
          <PageHeader title={t('title')} back={back} />
          <ErrorState error={q.error} onRetry={q.reload} />
        </div>
      ) : null}
    </LoadingArea>
  );
}

function DetailSkeleton({ back }: { back: ReactNode }) {
  return (
    <div className={s.detail}>
      {back}
      <Skeleton height={36} width="50%" />
      <SkeletonRows count={3} height={120} />
    </div>
  );
}

function OrderDetail({
  data,
  back,
  reload,
  setOrder,
  slots,
}: {
  data: Loaded;
  back: ReactNode;
  reload: () => void;
  setOrder: (o: Order) => void;
  slots?: OrderDetailSlots;
}) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const labels = useOrderLabels();
  const biz = useBusiness();
  const advance = useAdvanceOrder();
  const { order, receipt } = data;

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [shipOpen, setShipOpen] = useState(false);
  const [carrierRef, setCarrierRef] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelChip, setCancelChip] = useState<CancelChip | null>(null);
  const [cancelText, setCancelText] = useState('');
  const [cancelError, setCancelError] = useState<unknown>(null);
  const [refundPrompt, setRefundPrompt] = useState(false);
  const [refundOpen, setRefundOpen] = useState<{ lineId?: string } | null>(null);
  const [handBack, setHandBack] = useState<{ id: string; amountMinor: number } | null>(null);
  // A 403 on a step means the role (or branch scope) can't do it: hide the order actions from then on.
  const [stepDenied, setStepDenied] = useState(false);

  const refunds = receipt?.refunds ?? [];
  const serverRefundable = (order as Order & { refundableMinor?: number }).refundableMinor;
  const remaining = remainingRefundable(order.money.totalMinor, refunds, serverRefundable);
  const canFulfill = biz.can('orders.fulfill') && !stepDenied;
  const canRefund = biz.can('refunds.request');
  const action = primaryAction(order);
  const hubWaiting = waitingForHub(order);
  const cancellable = canFulfill && canCancelOrder(order);
  const isBox = order.channel === 'BOX';
  const partial = order.financialStatus === 'PARTIALLY_REFUNDED' || order.financialStatus === 'REFUND_PENDING';

  async function run(a: OrderAction, extra: { carrierReference?: string } = {}) {
    setBusy(true);
    setActionError(null);
    try {
      const next = await advance(order, a.toStatus, {
        ...(a.evidence ? { evidence: evidenceText(a.evidence) } : {}),
        ...extra,
      });
      setOrder(next);
      setShipOpen(false);
      toast.success(t('action.done'));
      reload();
    } catch (err) {
      const code = errorCode(err);
      if (code === 'VERSION_CONFLICT' || code === 'INVALID_TRANSITION' || errorStatus(err) === 412) reload();
      if (isForbidden(err)) {
        setStepDenied(true);
        setShipOpen(false);
      }
      setActionError(err);
    } finally {
      setBusy(false);
    }
  }

  const cancelReason = (() => {
    const chip = cancelChip && cancelChip !== 'other' ? t(`cancel.chips.${cancelChip}`) : '';
    const text = cancelText.trim();
    return chip && text ? `${chip}: ${text}` : chip || text;
  })();

  async function confirmCancel() {
    setCancelError(null);
    try {
      const next = await advance(order, 'CANCELLED', { reason: cancelReason.slice(0, 500) });
      setOrder(next);
      setCancelOpen(false);
      toast.success(t('cancel.done'));
      if (canRefund && next.financialStatus !== 'REFUNDED' && remaining > 0) setRefundPrompt(true);
      reload();
    } catch (err) {
      const code = errorCode(err);
      if (code === 'VERSION_CONFLICT' || code === 'INVALID_TRANSITION' || errorStatus(err) === 412) reload();
      if (isForbidden(err)) {
        setStepDenied(true);
        setCancelOpen(false);
        setActionError(err);
        return;
      }
      setCancelError(err);
    }
  }

  function onRefundRequested(refund: Refund) {
    setRefundOpen(null);
    setRefundPrompt(false);
    const amount = f.money(refund.amountMinor);
    if (refund.status === 'SUCCEEDED') {
      toast.success(order.paymentMethod === 'DEMO_WALLET' ? t('refund.wallet', { amount }) : t('refund.succeeded', { amount }));
    } else if (order.assurance === 'MERCHANT_CONFIRMED') {
      toast.info(t('refund.requested', { amount }));
      if (biz.can('refunds.confirm_manual')) setHandBack({ id: refund.id, amountMinor: refund.amountMinor });
    } else {
      toast.info(t('refund.provider'));
    }
    reload();
  }

  const slotCtx: OrderDetailSlotContext = {
    order,
    businessId: biz.businessId,
    openRefund: (lineId) => setRefundOpen({ lineId }),
    openCancel: () => setCancelOpen(true),
    reload,
  };

  const when = order.completedAt ?? order.createdAt;
  const subtitle = [labels.channel(order), labels.mode(order), when ? f.dateTime(when) : null].filter(Boolean).join(' · ');
  const method = labels.method(order.paymentMethod);

  const actionBar = (
    <div className={s.actionBar}>
      {action && canFulfill ? (
        <Button
          variant={action.toStatus === 'COMPLETED' ? 'green' : 'primary'}
          size="l"
          block
          loading={busy}
          onClick={() => (action.needsCarrierRef ? setShipOpen(true) : void run(action))}
        >
          {t(`action.${action.key}`)}
        </Button>
      ) : action && !canFulfill ? (
        <p className={s.actionNote}>{t('detail.askFulfill')}</p>
      ) : hubWaiting ? (
        <p className={s.actionNote}>{t('detail.hubDone')}</p>
      ) : (
        <p className={s.actionNote}>{t('detail.noActions')}</p>
      )}
      {actionError && !shipOpen ? <ActionError error={actionError} context={{ box: isBox }} /> : null}
      {cancellable && (
        <Button variant="ghost" size="m" className={s.dangerText} onClick={() => setCancelOpen(true)}>
          {t('action.cancel')}
        </Button>
      )}
    </div>
  );

  return (
    <div className={s.detail} data-action-bar="">
      <PageHeader
        back={back}
        title={
          <bdi dir="ltr" className={s.ref}>
            {order.reference}
          </bdi>
        }
        subtitle={subtitle}
        badges={
          <>
            <OrderStatusChip order={order} />
            <FinancialChip status={order.financialStatus} />
            <AssuranceChip assurance={order.assurance} />
          </>
        }
      />

      {refundPrompt && (
        <Banner
          tone="pending"
          action={
            <Button variant="secondary" size="s" onClick={() => setRefundOpen({})}>
              {t('cancel.refundNow')}
            </Button>
          }
        >
          {t('cancel.refundPrompt')}
        </Banner>
      )}

      <div className={s.detailColumns}>
        <div className={s.stack}>
          <section className={s.card} aria-labelledby="items-title">
            <h2 id="items-title" className={s.cardTitle}>
              {t('detail.items')}
            </h2>
            {isBox && <p className={s.meta}>{t('detail.boxNote')}</p>}
            <ul className={s.lines}>
              {order.lines.map((l) => (
                <li key={l.id} className={s.line}>
                  <span className={s.lineName} dir="auto">
                    {shortLineName(l.name)}
                  </span>
                  <span className={s.linePaid}>
                    <MoneyText minor={l.paidAllocationMinor} />
                  </span>
                  <span className={s.lineSub}>
                    {t('detail.qtyUnit', { qty: l.quantity, unit: f.money(l.unitPriceMinor) })}
                    {l.discountMinor > 0 ? ` · ${t('detail.lineDiscount', { amount: f.money(l.discountMinor) })}` : ''}
                  </span>
                </li>
              ))}
            </ul>
            <dl className={s.totals}>
              <div>
                <dt>{t('detail.subtotal')}</dt>
                <dd>
                  <MoneyText minor={order.money.subtotalMinor} />
                </dd>
              </div>
              {order.money.discountMinor > 0 && (
                <div>
                  <dt>{t('detail.discount')}</dt>
                  <dd>
                    −<MoneyText minor={order.money.discountMinor} />
                  </dd>
                </div>
              )}
              {order.money.deliveryMinor > 0 && (
                <div>
                  <dt>{t('detail.delivery')}</dt>
                  <dd>
                    <MoneyText minor={order.money.deliveryMinor} />
                  </dd>
                </div>
              )}
              {order.money.feeMinor > 0 && (
                <div>
                  <dt>{t('detail.fee')}</dt>
                  <dd>
                    <MoneyText minor={order.money.feeMinor} />
                  </dd>
                </div>
              )}
              <div className={s.totalRow}>
                <dt>{t('detail.total')}</dt>
                <dd>
                  <MoneyText minor={order.money.totalMinor} />
                </dd>
              </div>
            </dl>
            {receipt?.taxLabel && <p className={s.meta}>{t('detail.demoTax', { label: receipt.taxLabel })}</p>}
          </section>

          {slots?.afterLines?.(slotCtx)}

          <section className={s.card} aria-labelledby="handover-title">
            <h2 id="handover-title" className={s.cardTitle}>
              {t('detail.fulfillment')}
            </h2>
            <dl className={s.kv}>
              <div>
                <dt>{t('detail.fulfillment')}</dt>
                <dd>{labels.mode(order)}</dd>
              </div>
              {order.fulfillment.deliveryAddress && (
                <div>
                  <dt>{t('detail.address')}</dt>
                  <dd dir="auto">{order.fulfillment.deliveryAddress}</dd>
                </div>
              )}
              {order.fulfillment.contactPhone && (
                <div>
                  <dt>{t('detail.phone')}</dt>
                  <dd>
                    <a href={`tel:${order.fulfillment.contactPhone}`} dir="ltr">
                      {order.fulfillment.contactPhone}
                    </a>
                  </dd>
                </div>
              )}
              {order.fulfillment.carrierReference && (
                <div>
                  <dt>{t('detail.carrierRef')}</dt>
                  <dd dir="auto">{order.fulfillment.carrierReference}</dd>
                </div>
              )}
              {order.fulfillment.deliveredAt && (
                <div>
                  <dt>{t('detail.receipt')}</dt>
                  <dd>{t('detail.deliveredAt', { date: f.dateTime(order.fulfillment.deliveredAt) })}</dd>
                </div>
              )}
            </dl>
            {order.fulfillment.publicInstructions && (
              <p className={s.meta} dir="auto">
                {order.fulfillment.publicInstructions}
              </p>
            )}
          </section>

          {biz.can('refunds.read') || canRefund || refunds.length > 0 ? (
            <RefundsCard
              order={order}
              refunds={refunds}
              remainingMinor={remaining}
              onRefundItems={canRefund ? () => setRefundOpen({}) : undefined}
              onHandBack={setHandBack}
              onChanged={reload}
            />
          ) : null}
        </div>

        <div className={s.stack}>
          <section className={s.card} aria-labelledby="payment-title">
            <h2 id="payment-title" className={s.cardTitle}>
              {t('detail.payment')}
            </h2>
            {method && <p className={p.muted}>{t('detail.paidWith', { method })}</p>}
            <p className={s.meta}>{labels.assurance(order.assurance)}</p>
            {biz.can('finance.read') && order.assurance !== 'MERCHANT_CONFIRMED' && (
              <TextLink href={`/${biz.businessId}/settlements?order=${order.id}`}>{t('detail.statement')}</TextLink>
            )}
            <h3 className={s.cardTitle}>{t('detail.passport')}</h3>
            <StampLine status={order.stampStatus} partialRefund={partial} />
          </section>
          {actionBar}
        </div>
      </div>

      <Sheet
        open={shipOpen}
        onClose={() => setShipOpen(false)}
        title={t('ship.title')}
        description={t('ship.body')}
        variant="bottom"
        size="s"
        dismissible={!busy}
        footer={
          <Button
            variant="primary"
            size="l"
            block
            loading={busy}
            disabled={carrierRef.trim().length === 0}
            onClick={() => action && void run(action, { carrierReference: carrierRef.trim().slice(0, 200) })}
          >
            {t('ship.confirm')}
          </Button>
        }
      >
        <form
          className={s.sheetForm}
          onSubmit={(e) => {
            e.preventDefault();
            if (action && carrierRef.trim()) void run(action, { carrierReference: carrierRef.trim().slice(0, 200) });
          }}
        >
          <Field label={t('ship.ref')} hint={t('ship.refHint')}>
            <Input value={carrierRef} onChange={(e) => setCarrierRef(e.target.value)} maxLength={200} autoComplete="off" enterKeyHint="done" data-autofocus />
          </Field>
          {actionError && shipOpen ? <ActionError error={actionError} /> : null}
        </form>
      </Sheet>

      <ConfirmSheet
        open={cancelOpen}
        onClose={() => {
          setCancelOpen(false);
          setCancelError(null);
        }}
        title={t('cancel.title')}
        body={t('cancel.body')}
        tone="danger"
        confirmLabel={t('cancel.confirm')}
        cancelLabel={t('cancel.keep')}
        confirmDisabled={cancelReason.length < 3}
        onConfirm={confirmCancel}
        error={cancelError ? <ActionError error={cancelError} context={{ box: isBox }} /> : undefined}
      >
        <fieldset className={p.fieldset}>
          <legend className={p.legend}>{t('cancel.reason')}</legend>
          <div className={s.reasonChips}>
            {CANCEL_CHIPS.map((c) => (
              <button key={c} type="button" className={s.chip} aria-pressed={cancelChip === c} onClick={() => setCancelChip(cancelChip === c ? null : c)}>
                {t(`cancel.chips.${c}`)}
              </button>
            ))}
          </div>
        </fieldset>
        <Field label={t('cancel.reason')} hint={t('cancel.reasonHint')} optional={cancelChip !== null && cancelChip !== 'other'}>
          <Textarea rows={2} maxLength={400} value={cancelText} onChange={(e) => setCancelText(e.target.value)} />
        </Field>
      </ConfirmSheet>

      <RefundSheet
        open={refundOpen !== null}
        onClose={() => setRefundOpen(null)}
        order={order}
        remainingMinor={remaining}
        preselectLineId={refundOpen?.lineId}
        onRequested={onRefundRequested}
      />

      <HandBackSheet
        open={handBack !== null}
        onClose={() => setHandBack(null)}
        refund={handBack}
        paymentMethod={order.paymentMethod}
        onConfirmed={() => {
          setHandBack(null);
          toast.success(t('handBack.done'));
          reload();
        }}
        onStale={reload}
      />
    </div>
  );
}
