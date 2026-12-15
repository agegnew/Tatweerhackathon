'use client';

// "Refund items" (biz-sell §2.4, FE-023): choose lines, quantity and amount, a reason and what happens to the stock.
// The server decides every limit: "Up to AED X" is the order-level remainder from the receipt, and a 409 REFUND_*
// answer prefills the exact per-line limit it sends back. A request is not money returned: the caller shows what
// happens next (demo wallet: done; cash/terminal: hand back; provider: wait for the provider).
import { useMemo, useState } from 'react';
import type { Order, Refund } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, Checkbox, Field, Input, QuantityStepper, Sheet, Textarea } from '@liwa/ui';
import { filsToInput, toFils } from '@liwa/utils';
import { api, errorCode, isApiError, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { ordersCopy } from './copy';
import { ActionError, isDefinitive } from './errors';
import { shortLineName } from './format';
import { shareFor } from './refund-math';
import p from '@/core/page.module.css';
import s from './orders.module.css';

type Restock = 'NONE' | 'INSPECT' | 'RESTOCK';
type ReasonChip = 'damaged' | 'wrongItem' | 'changedMind' | 'other';
const REASONS: readonly ReasonChip[] = ['damaged', 'wrongItem', 'changedMind', 'other'];

interface LineState {
  on: boolean;
  qty: number;
  amount: string;
  /** The person typed the amount: keep it when the quantity changes. */
  edited: boolean;
  note?: string;
}

export interface RefundSheetProps {
  open: boolean;
  onClose: () => void;
  order: Order;
  /** Order-level amount that can still be refunded (display and a soft check). */
  remainingMinor: number;
  /** Pre-select one line ("Refund the missing item" from the Liwa Box panel). */
  preselectLineId?: string;
  onRequested: (refund: Refund) => void;
}

/** What can still be refunded on a line: the server's figure when it sends one (backend addition B5), else the paid share. */
function lineRefundable(l: Order['lines'][number]): number {
  const server = (l as { refundableMinor?: number }).refundableMinor;
  return typeof server === 'number' && Number.isFinite(server) ? Math.max(0, server) : l.paidAllocationMinor;
}

export function RefundSheet(props: RefundSheetProps) {
  // Remount per opening so every opening starts from the order as it is now.
  if (!props.open) return null;
  return <RefundForm {...props} />;
}

function RefundForm({ open, onClose, order, remainingMinor, preselectLineId, onRequested }: RefundSheetProps) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const { businessId } = useBusiness();
  const intent = useIntentKey();

  const [lines, setLines] = useState<Record<string, LineState>>(() =>
    Object.fromEntries(
      order.lines.map((l) => [
        l.id,
        { on: l.id === preselectLineId || order.lines.length === 1, qty: l.quantity, amount: filsToInput(lineRefundable(l)), edited: false },
      ]),
    ),
  );
  const [delivery, setDelivery] = useState<{ on: boolean; amount: string }>({ on: false, amount: filsToInput(order.money.deliveryMinor) });
  const [fee, setFee] = useState<{ on: boolean; amount: string }>({ on: false, amount: filsToInput(order.money.feeMinor) });
  const [reasonChip, setReasonChip] = useState<ReasonChip | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [restock, setRestock] = useState<Restock>('NONE');
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const itemLinesOn = order.lines.some((l) => lines[l.id]?.on);
  const effectiveRestock: Restock = itemLinesOn ? restock : 'NONE';

  const reason = useMemo(() => {
    const chip = reasonChip && reasonChip !== 'other' ? t(`refund.reasonChips.${reasonChip}`) : '';
    const text = reasonText.trim();
    return chip && text ? `${chip}: ${text}` : chip || text;
  }, [reasonChip, reasonText, t]);

  // Display only: what the person asked for (the server computes and checks the real refund).
  const parsed = useMemo(() => {
    const out: { lines: Array<Record<string, unknown>>; total: number; invalid: boolean } = { lines: [], total: 0, invalid: false };
    for (const l of order.lines) {
      const st = lines[l.id];
      if (!st?.on) continue;
      const minor = toFils(st.amount);
      if (minor === null || minor <= 0) {
        out.invalid = true;
        continue;
      }
      out.lines.push({ orderLineId: l.id, kind: 'MERCHANDISE', quantity: st.qty, amountMinor: minor });
      out.total += minor;
    }
    for (const [kind, st] of [['DELIVERY', delivery], ['FEE', fee]] as const) {
      if (!st.on) continue;
      const minor = toFils(st.amount);
      if (minor === null || minor <= 0) {
        out.invalid = true;
        continue;
      }
      out.lines.push({ kind, amountMinor: minor });
      out.total += minor;
    }
    return out;
  }, [order.lines, lines, delivery, fee]);

  const setLine = (id: string, patch: Partial<LineState>) => setLines((all) => ({ ...all, [id]: { ...all[id], ...patch } }));

  async function submit() {
    setProblem(null);
    setError(null);
    if (parsed.invalid) return setProblem(t('refund.amountInvalid'));
    if (parsed.lines.length === 0 || parsed.total <= 0) return setProblem(t('refund.pickSomething'));
    if (parsed.total > remainingMinor) return setProblem(t('refund.overTotal'));
    if (reason.length < 3) return setProblem(t('refund.reasonShort'));
    const body = { lines: parsed.lines, reason: reason.slice(0, 1000), restockPolicy: effectiveRestock };
    setBusy(true);
    try {
      const res = await api.post<{ data: Refund }>(`/businesses/${businessId}/orders/${order.id}/refunds`, body, { idempotencyKey: intent.keyFor(body) });
      intent.reset();
      onRequested(res.data);
    } catch (err) {
      if (isDefinitive(err)) intent.reset();
      applyServerLimits(err);
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  /** 409 REFUND_* details carry the exact limit: prefill it so the next tap succeeds. */
  function applyServerLimits(err: unknown) {
    if (!isApiError(err)) return;
    const code = errorCode(err);
    for (const d of err.details) {
      const lineId = typeof d.orderLineId === 'string' ? d.orderLineId : null;
      if (code === 'REFUND_AMOUNT_EXCEEDED' && typeof d.refundableMinor === 'number') {
        if (lineId && lines[lineId]) setLine(lineId, { amount: filsToInput(d.refundableMinor), edited: true, note: t('refund.serverLimit', { amount: f.money(d.refundableMinor) }) });
        else if (d.kind === 'DELIVERY') setDelivery((x) => ({ ...x, amount: filsToInput(d.refundableMinor as number) }));
        else if (d.kind === 'FEE') setFee((x) => ({ ...x, amount: filsToInput(d.refundableMinor as number) }));
      }
      if (code === 'REFUND_QUANTITY_EXCEEDED' && lineId && typeof d.refundableQuantity === 'number' && lines[lineId]) {
        const q = Math.max(0, d.refundableQuantity);
        const line = order.lines.find((l) => l.id === lineId)!;
        setLine(lineId, q === 0 ? { on: false, note: t('refund.serverQty', { count: 0 }) } : { qty: q, amount: filsToInput(shareFor(line.paidAllocationMinor, line.quantity, q)), note: t('refund.serverQty', { count: q }) });
      }
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('refund.title')}
      variant="bottom"
      size="m"
      dismissible={!busy}
      footer={
        <Button variant="primary" size="l" block loading={busy} onClick={() => void submit()}>
          {t('refund.request', { amount: f.money(parsed.total) })}
        </Button>
      }
    >
      <form
        className={s.sheetForm}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className={s.upTo}>{t('refund.upTo', { amount: f.money(remainingMinor) })}</p>

        <fieldset className={p.fieldset}>
          <legend className={p.legend}>{t('refund.choose')}</legend>
          <div className={s.skeletonStack}>
            {order.lines.map((l) => {
              const st = lines[l.id];
              const name = shortLineName(l.name);
              return (
                <div key={l.id} className={s.refundLine} data-on={st.on ? '' : undefined}>
                  <Checkbox
                    label={<span dir="auto">{name}</span>}
                    description={t('refund.amountHint', { amount: f.money(l.paidAllocationMinor) }) + ` · ×${l.quantity}`}
                    checked={st.on}
                    onChange={(e) => setLine(l.id, { on: e.target.checked, note: undefined })}
                  />
                  {st.on && (
                    <div className={s.refundLineControls}>
                      {l.quantity > 1 ? (
                        <Field label={t('refund.lineQty')}>
                          <QuantityStepper
                            value={st.qty}
                            min={1}
                            max={l.quantity}
                            name={name}
                            onChange={(q) => setLine(l.id, { qty: q, amount: st.edited ? st.amount : filsToInput(shareFor(l.paidAllocationMinor, l.quantity, q)) })}
                          />
                        </Field>
                      ) : (
                        <span />
                      )}
                      <Field label={t('refund.amount')} error={st.note}>
                        <Input
                          inputMode="decimal"
                          enterKeyHint="done"
                          autoComplete="off"
                          className={s.money}
                          startAdornment="AED"
                          value={st.amount}
                          onChange={(e) => setLine(l.id, { amount: e.target.value, edited: true, note: undefined })}
                        />
                      </Field>
                    </div>
                  )}
                </div>
              );
            })}
            {order.money.deliveryMinor > 0 && (
              <ExtraLine label={t('refund.delivery')} state={delivery} onChange={setDelivery} amountLabel={t('refund.amount')} />
            )}
            {order.money.feeMinor > 0 && <ExtraLine label={t('refund.fee')} state={fee} onChange={setFee} amountLabel={t('refund.amount')} />}
          </div>
        </fieldset>

        <fieldset className={p.fieldset}>
          <legend className={p.legend}>{t('refund.reason')}</legend>
          <div className={s.reasonChips}>
            {REASONS.map((r) => (
              <button key={r} type="button" className={s.chip} aria-pressed={reasonChip === r} onClick={() => setReasonChip(reasonChip === r ? null : r)}>
                {t(`refund.reasonChips.${r}`)}
              </button>
            ))}
          </div>
        </fieldset>
        <Field label={t('refund.reasonText')} optional={reasonChip !== null && reasonChip !== 'other'}>
          <Textarea rows={2} maxLength={900} value={reasonText} onChange={(e) => setReasonText(e.target.value)} enterKeyHint="done" />
        </Field>

        <fieldset className={p.radioList} disabled={!itemLinesOn}>
          <legend className={p.legend}>{t('refund.stock')}</legend>
          {(['NONE', 'INSPECT', 'RESTOCK'] as const).map((r) => (
            <label key={r} className={p.radio}>
              <input type="radio" name="restock" value={r} checked={effectiveRestock === r} onChange={() => setRestock(r)} />
              <span>{t(`refund.${r}`)}</span>
            </label>
          ))}
        </fieldset>

        {problem && (
          <p className={p.danger} role="alert">
            {problem}
          </p>
        )}
        <ActionError error={error} />
      </form>
    </Sheet>
  );
}

function ExtraLine({
  label,
  amountLabel,
  state,
  onChange,
}: {
  label: string;
  amountLabel: string;
  state: { on: boolean; amount: string };
  onChange: (next: { on: boolean; amount: string }) => void;
}) {
  return (
    <div className={s.refundLine} data-on={state.on ? '' : undefined}>
      <Checkbox label={label} checked={state.on} onChange={(e) => onChange({ ...state, on: e.target.checked })} />
      {state.on && (
        <Field label={amountLabel}>
          <Input
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            className={s.money}
            startAdornment="AED"
            value={state.amount}
            onChange={(e) => onChange({ ...state, amount: e.target.value })}
          />
        </Field>
      )}
    </div>
  );
}
