'use client';

// A confirmation toast with one optional action ("Following Al Hamra Dates. … [Get their news]"), above the tab bar on
// phones and at the bottom end corner on desktop. Rendered into <body> so no parent (the store hero clips and isolates
// its children) can hide or trap it; html carries lang/dir, and the font variables are added here. It stays while it
// has focus or the pointer, so the action can be reached by keyboard.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@liwa/i18n';
import { instrument, notoArabic } from '@/core/fonts';
import { IconCheckCircle, IconClose, IconInfo } from '@/core/ui/icons';
import s from './following.module.css';

const SHOW_MS = 6000;

export interface ToastMessage {
  text: string;
  tone?: 'ok' | 'error';
  action?: { label: string; onClick: () => void };
  /** Changes for every new message, so the same words shown twice restart the timer. */
  id: number;
}

export function ActionToast({ message, onDone }: { message: ToastMessage | null; onDone: () => void }) {
  const t = useT();
  const [held, setHeld] = useState(false);
  const done = useRef(onDone);

  useEffect(() => {
    done.current = onDone;
  });

  useEffect(() => {
    if (!message || held) return;
    const timer = window.setTimeout(() => done.current(), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [message, held]);

  if (!message || typeof document === 'undefined') return null;
  const finish = () => {
    setHeld(false);
    done.current();
  };
  const Icon = message.tone === 'error' ? IconInfo : IconCheckCircle;
  return createPortal(
    <div className={`${s.toastRegion} ${instrument.variable} ${notoArabic.variable}`}>
      <div
        key={message.id}
        className={`${s.toast} ${message.tone === 'error' ? s.toastError : ''}`}
        role={message.tone === 'error' ? 'alert' : 'status'}
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
        }}
      >
        <Icon size={18} />
        <span className={s.toastText}>{message.text}</span>
        {message.action && (
          <button
            type="button"
            className={s.toastAction}
            onClick={() => {
              message.action?.onClick();
              finish();
            }}
          >
            {message.action.label}
          </button>
        )}
        <button type="button" className={s.toastClose} aria-label={t('ui.close')} onClick={finish}>
          <IconClose size={16} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
