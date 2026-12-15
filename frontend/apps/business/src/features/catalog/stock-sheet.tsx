'use client';

// Change stock of one option at one stall (biz-catalog §2.5): Add / Remove / Count, a reason, then
// POST inventory/adjustments. The numbers shown are always the server's: the sheet renders the returned balance and
// never computes it locally. Remove is guarded on the client (onHand − n ≥ held); Count reads the freshest balance
// at submit time. A network failure keeps the sheet and the same Idempotency-Key for the retry.
import { useId, useState, type FormEvent } from 'react';
import { Button, ErrorState, Field, Notice, SegmentedControl, Sheet, Textarea, toast } from '@liwa/ui';
import { errorCode, errorStatus, fieldErrorsOf, isApiError, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { adjustStock } from './catalog-api';
import { STOCK_REASONS, type StockReason } from './copy';
import { CountInput } from './fields';
import { useCatalogError, useCatalogT } from './labels';
import { maxRemovable, parseCount, stockDelta, type StockMode, type StockRow } from './model';
import c from './catalog.module.css';

const REASONS_FOR: Record<StockMode, StockReason[]> = {
  add: ['arrived', 'correction'],
  remove: ['damaged', 'sample', 'correction'],
  count: ['counted', 'correction'],
};
const OTHER = 'other';
const QTY_MAX = 1_000_000;

export interface StockSheetProps {
  variantId: string;
  optionName: string;
  branchId: string;
  stallName: string;
  /** The last server balance for this option at this stall (zeros when there is no row yet). */
  row: StockRow;
  onClose: () => void;
  /** The returned balance after a change, or a fresher one after STOCK_CHANGED. */
  onBalance: (row: StockRow) => void;
  /** Re-read the stall's stock; resolves with this option's fresh row (null when it failed). */
  refresh: () => Promise<StockRow | null>;
}

export function StockSheet({ variantId, optionName, branchId, stallName, row, onClose, onBalance, refresh }: StockSheetProps) {
  const t = useCatalogT();
  const describe = useCatalogError();
  const formId = useId().replace(/:/g, '');
  const { businessId } = useBusiness();
  const intent = useIntentKey();

  const [mode, setMode] = useState<StockMode>('add');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState<StockReason | typeof OTHER | null>(null);
  const [other, setOther] = useState('');
  const [qtyError, setQtyError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ text: string; error?: unknown } | null>(null);
  const [busy, setBusy] = useState(false);

  const limit = maxRemovable(row);
  const n = parseCount(qty, mode === 'count' ? 0 : 1, QTY_MAX);
  const delta = n === null ? null : stockDelta(mode, n, row.onHand);
  const overHeld = mode === 'remove' && n !== null && n > limit;
  const countBelowHeld = mode === 'count' && n !== null && n < row.reserved;

  function changeMode(next: StockMode) {
    setMode(next);
    setQtyError(null);
    setFailure(null);
    if (reason && reason !== OTHER && !REASONS_FOR[next].includes(reason)) setReason(null);
  }

  function reasonText(): string | null {
    if (reason === OTHER) {
      const text = other.trim();
      return text.length >= 3 && text.length <= 500 ? text : null;
    }
    return reason ? STOCK_REASONS[reason] : null;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const qtyNow = parseCount(qty, mode === 'count' ? 0 : 1, QTY_MAX);
    const why = reasonText();
    setQtyError(qtyNow === null ? (mode === 'count' ? t('stockSheet.countError') : t('stockSheet.qtyError')) : null);
    setReasonError(why ? null : reason === OTHER ? t('stockSheet.reasonError') : t('stockSheet.chooseReason'));
    if (qtyNow === null || !why) return;
    if (mode === 'remove' && qtyNow > limit) {
      setQtyError(t('stockSheet.maxRemove', { max: limit, reserved: row.reserved }));
      return;
    }

    setBusy(true);
    setFailure(null);
    try {
      // Count: compare against the freshest on-hand, never a number that is 20 s old.
      let onHand = row.onHand;
      if (mode === 'count') {
        const fresh = await refresh();
        if (fresh) onHand = fresh.onHand;
        if (fresh && qtyNow < fresh.reserved) {
          setQtyError(t('stockSheet.maxRemove', { max: maxRemovable(fresh), reserved: fresh.reserved }));
          return;
        }
      }
      const quantityDelta = stockDelta(mode, qtyNow, onHand);
      if (quantityDelta === 0) {
        setQtyError(t('stockSheet.noChange'));
        return;
      }
      const body = { variantId, branchId, quantityDelta, reason: why };
      const balance = await adjustStock(businessId, body, intent.keyFor(body));
      intent.reset();
      onBalance(balance);
      toast.success(t('stockSheet.saved'));
      onClose();
    } catch (err) {
      if (!isApiError(err)) {
        setFailure({ text: t('errors.generic'), error: err });
      } else if (err.status === 0) {
        // Same body → same key on "Save" again: the server replays instead of applying twice.
        setFailure({ text: t('errors.offline'), error: err });
      } else if (errorCode(err) === 'STOCK_CHANGED') {
        const d = (Array.isArray(err.details) ? err.details[0] : null) as { onHand?: number; reserved?: number; available?: number } | null;
        const onHand = typeof d?.onHand === 'number' ? d.onHand : row.onHand;
        const reserved = typeof d?.reserved === 'number' ? d.reserved : row.reserved;
        setFailure({
          text: reserved > 0 ? t('stockSheet.heldLimit', { max: Math.max(0, onHand - reserved), reserved }) : t('stockSheet.belowZero', { onHand }),
        });
        const fresh = await refresh();
        if (fresh) onBalance(fresh);
        intent.reset();
      } else if (errorCode(err) === 'QUANTITY_OUT_OF_RANGE') {
        setFailure({ text: t('stockSheet.tooMuch') });
        intent.reset();
      } else if (errorStatus(err) === 404) {
        setFailure({ text: t('stockSheet.gone') });
        await refresh();
        intent.reset();
      } else if (errorStatus(err) === 403 && /branch/i.test(err.message)) {
        setFailure({ text: t('stockSheet.ownStall') });
      } else {
        const fields = fieldErrorsOf(err);
        if (fields.reason) setReasonError(t('stockSheet.reasonError'));
        if (fields.quantityDelta) setQtyError(t('stockSheet.qtyError'));
        setFailure({ text: describe(err), error: err });
        if (errorCode(err) !== 'RATE_LIMITED') intent.reset();
      }
    } finally {
      setBusy(false);
    }
  }

  const reasons = REASONS_FOR[mode];
  const qtyLabel = t(`stockSheet.qty.${mode}`);
  const preview =
    delta !== null && qtyError === null && !overHeld && !countBelowHeld && (mode === 'count' || mode === 'remove')
      ? delta === 0
        ? t('stockSheet.noChange')
        : t('stockSheet.preview', { delta: delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`, from: row.onHand, to: row.onHand + delta })
      : null;

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('stockSheet.title', { option: optionName, stall: stallName })}
      description={t('stockSheet.current', { onHand: row.onHand, reserved: row.reserved, available: row.available })}
      dismissible={!busy}
      footer={
        <Button type="submit" form={formId} variant="primary" size="l" block loading={busy} disabled={overHeld || countBelowHeld}>
          {t('stockSheet.save')}
        </Button>
      }
    >
      <form id={formId} className={c.sheetForm} onSubmit={(e) => void submit(e)} noValidate>
        <SegmentedControl<StockMode>
          label={t('stockSheet.modeLabel')}
          value={mode}
          onChange={changeMode}
          options={(['add', 'remove', 'count'] as const).map((m) => ({ value: m, label: t(`stockSheet.mode.${m}`) }))}
        />
        <Field
          label={qtyLabel}
          error={
            qtyError ??
            (overHeld || countBelowHeld ? t('stockSheet.maxRemove', { max: limit, reserved: row.reserved }) : undefined)
          }
          hint={mode === 'remove' && row.reserved > 0 && !overHeld ? t('stockSheet.maxRemove', { max: limit, reserved: row.reserved }) : undefined}
          required
        >
          <CountInput
            value={qty}
            onChange={(v) => {
              setQty(v);
              setQtyError(null);
            }}
            maxLength={7}
            enterKeyHint="next"
            data-autofocus
          />
        </Field>
        {preview && (
          <p className={c.preview} aria-live="polite">
            {preview}
          </p>
        )}

        <div className={c.chipField}>
          <span id={`${formId}-reason`} className={c.chipLegend}>
            {t('stockSheet.reason')}
          </span>
          <div role="group" aria-labelledby={`${formId}-reason`} className={c.chips}>
            {reasons.map((r) => (
              <button
                key={r}
                type="button"
                className={c.chip}
                aria-pressed={reason === r}
                onClick={() => {
                  setReason(r);
                  setReasonError(null);
                }}
              >
                {t(`stockSheet.reasons.${r}`)}
              </button>
            ))}
            <button
              type="button"
              className={c.chip}
              aria-pressed={reason === OTHER}
              onClick={() => {
                setReason(OTHER);
                setReasonError(null);
              }}
            >
              {t('stockSheet.other')}
            </button>
          </div>
          {reason === OTHER ? (
            <Field label={t('stockSheet.otherLabel')} error={reasonError ?? undefined}>
              <Textarea value={other} onChange={(e) => setOther(e.target.value)} maxLength={500} rows={2} autoFocus dir="auto" />
            </Field>
          ) : (
            reasonError && (
              <p className={c.fieldError} role="alert">
                {reasonError}
              </p>
            )
          )}
        </div>

        {failure &&
          (failure.error && isApiError(failure.error) && failure.error.status !== 0 ? (
            <ErrorState error={failure.error} title={failure.text} fieldErrorsShown />
          ) : (
            <Notice tone="danger" live>
              {failure.text}
            </Notice>
          ))}
      </form>
    </Sheet>
  );
}
