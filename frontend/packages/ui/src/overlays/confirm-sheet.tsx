'use client';

import { useState, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { Button } from '../actions/button';
import { uiCopy } from '../copy';
import { Sheet } from './sheet';
import s from './overlays.module.css';

export interface ConfirmSheetProps {
  open: boolean;
  onClose: () => void;
  /** A question: "Cancel this sale?" */
  title: ReactNode;
  /** One sentence: what happens. */
  body?: ReactNode;
  /** Optional list of effects ("The customer gets AED 35.00 back"). */
  effects?: ReactNode[];
  /** Extra content above the buttons, e.g. a reason field (the caller owns its state). */
  children?: ReactNode;
  confirmLabel: ReactNode;
  /** Default "Keep it". */
  cancelLabel?: ReactNode;
  /** danger = destructive; green = money-positive ("Confirm cash received"); primary otherwise. */
  tone?: 'danger' | 'green' | 'primary';
  /** May return a promise: the sheet shows "busy" and cannot be dismissed until it settles. The caller closes it. */
  onConfirm: () => void | Promise<unknown>;
  /** Busy from outside (e.g. a mutation hook). */
  busy?: boolean;
  /** Disable confirm (e.g. the reason is still empty). */
  confirmDisabled?: boolean;
  /** Error to show above the buttons (an <ErrorState/> or a sentence). */
  error?: ReactNode;
}

/** Replaces every window.confirm: title as a question, one consequence, Confirm + Keep it. */
export function ConfirmSheet({
  open,
  onClose,
  title,
  body,
  effects,
  children,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  onConfirm,
  busy,
  confirmDisabled,
  error,
}: ConfirmSheetProps) {
  const t = useT(uiCopy);
  const [pending, setPending] = useState(false);
  const running = busy || pending;

  async function confirm() {
    const result = onConfirm();
    if (!(result instanceof Promise)) return;
    setPending(true);
    try {
      await result;
    } catch {
      // The caller shows the error through `error`.
    } finally {
      setPending(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      description={body}
      variant="center"
      size="s"
      dismissible={!running}
      footer={
        <div className={s.confirmActions}>
          <Button variant={tone} block loading={running} disabled={confirmDisabled} onClick={() => void confirm()}>
            {confirmLabel}
          </Button>
          <Button variant="secondary" block disabled={running} onClick={onClose}>
            {cancelLabel ?? t('keepIt')}
          </Button>
        </div>
      }
    >
      {(effects?.length || children || error) && (
        <div className={s.confirmBody}>
          {effects && effects.length > 0 && (
            <ul className={s.effects}>
              {effects.map((effect, i) => (
                <li key={i}>{effect}</li>
              ))}
            </ul>
          )}
          {children}
          {error}
        </div>
      )}
    </Sheet>
  );
}
