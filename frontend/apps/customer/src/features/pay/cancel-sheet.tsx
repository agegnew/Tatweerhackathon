'use client';

// "Cancel purchase" (FE-023 customer side, cust-pay §2.2.1): a bottom sheet with one required reason chip. Offered while
// the sale is OPEN or waiting for cash / the card machine; never while a card payment is unresolved (the server would
// answer PAYMENT_UNRESOLVED). One Idempotency-Key per checkout, so a double tap or a retry cancels once.
import { useId, useRef, useState } from 'react';
import { useDescribeError, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { useOnline } from '@/core/online';
import { ConfirmSheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import { payCopy } from './copy';
import { OfflineNote } from './kit';
import s from './pay.module.css';
import type { Checkout } from './types';

const REASONS = ['wrong', 'mind', 'other'] as const;

export interface CancelSheetProps {
  open: boolean;
  checkoutId: string;
  onClose: () => void;
  /** The server's answer (status CANCELLED), or a re-read is needed (`null`). */
  onDone: (checkout: Checkout | null) => void;
}

export function CancelSheet({ open, checkoutId, onClose, onDone }: CancelSheetProps) {
  const t = useT(payCopy);
  const describe = useDescribeError();
  const online = useOnline();
  const id = useId().replace(/:/g, '');
  const [reason, setReason] = useState<(typeof REASONS)[number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  async function confirm() {
    if (!reason) {
      setError(t('cancel.pickReason'));
      return;
    }
    if (!online) return;
    setError(null);
    key.current ??= newIdempotencyKey();
    try {
      const res = await api.post<{ data: Checkout }>(`/checkouts/${encodeURIComponent(checkoutId)}/cancel`, { reason: t(`cancel.reasons.${reason}`) }, { idempotencyKey: key.current });
      onDone(res.data);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status === 0) {
        setError(describe(err)?.title ?? null); // same key on retry: the server replays, never cancels twice
        return;
      }
      if (err.code === 'PAYMENT_UNRESOLVED') setError(t('cancel.unresolved'));
      else if (err.code === 'CHECKOUT_ALREADY_PAID') {
        setError(t('cancel.alreadyPaid'));
        onDone(null);
      } else if (err.code === 'CHECKOUT_STATE_CONFLICT') {
        setError(t('cancel.timedOut'));
        onDone(null);
      } else setError(describe(err)?.title ?? null);
    }
  }

  return (
    <ConfirmSheet
      open={open}
      onClose={onClose}
      title={t('cancel.title')}
      body={t('cancel.body')}
      confirmLabel={t('cancel.confirm')}
      busyLabel={t('cancel.busy')}
      cancelLabel={t('cancel.keep')}
      tone="danger"
      onConfirm={confirm}
    >
      <div className={u.stack}>
        <fieldset className={s.reasons} aria-describedby={error ? `${id}-err` : undefined}>
          <legend>{t('cancel.reasonLabel')}</legend>
          {REASONS.map((r) => (
            <label key={r} className={s.reason}>
              <input
                type="radio"
                name={`${id}-reason`}
                value={r}
                checked={reason === r}
                onChange={() => {
                  setReason(r);
                  setError(null);
                }}
              />
              {t(`cancel.reasons.${r}`)}
            </label>
          ))}
        </fieldset>
        <OfflineNote online={online} />
        {error && (
          <p id={`${id}-err`} className={u.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </ConfirmSheet>
  );
}
