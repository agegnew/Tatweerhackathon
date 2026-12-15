'use client';

// Confirmations only ("Order marked ready", "Saved"). Errors stay inline (ErrorState or field errors), and payment
// outcomes are on-page states, never toasts. One toast at a time, queued; 4 s (6 s with an action), paused while hovered
// or focused. Mount <Toaster /> once per app shell; call `toast.success('Saved')` (or useToast()) from anywhere.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { uiCopy } from '../copy';
import { cx } from '../cx';
import { IconCheckCircle, IconClose, IconInfo } from '../icons';
import s from './toast.module.css';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  tone?: 'success' | 'info';
  action?: ToastAction;
  /** Milliseconds (default 4000, or 6000 with an action). */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
  message: ReactNode;
}

let queue: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getCurrent = () => queue[0] ?? null;
const getServer = () => null;

function show(message: ReactNode, options: ToastOptions = {}): number {
  const id = nextId++;
  queue = [...queue, { id, message, ...options }];
  emit();
  return id;
}

function dismiss(id?: number) {
  const before = queue.length;
  queue = id === undefined ? queue.slice(1) : queue.filter((t) => t.id !== id);
  if (queue.length !== before) emit();
}

export const toast = {
  show,
  success: (message: ReactNode, options: Omit<ToastOptions, 'tone'> = {}) => show(message, { ...options, tone: 'success' }),
  info: (message: ReactNode, options: Omit<ToastOptions, 'tone'> = {}) => show(message, { ...options, tone: 'info' }),
  dismiss,
};

export function useToast() {
  return toast;
}

/** The single live region that shows queued toasts. Mount once (in the app shell). */
export function Toaster() {
  const t = useT(uiCopy);
  const current = useSyncExternalStore(subscribe, getCurrent, getServer);
  const [paused, setPaused] = useState(false);
  const remaining = useRef(0);
  const startedAt = useRef(0);

  useEffect(() => {
    if (!current) return;
    remaining.current = current.duration ?? (current.action ? 6000 : 4000);
  }, [current]);

  useEffect(() => {
    if (!current || paused) return;
    startedAt.current = Date.now();
    const id = window.setTimeout(() => dismiss(current.id), remaining.current);
    return () => {
      window.clearTimeout(id);
      remaining.current = Math.max(800, remaining.current - (Date.now() - startedAt.current));
    };
  }, [current, paused]);

  return (
    <div className={s.region} role="status" aria-live="polite">
      {current && (
        <div
          key={current.id}
          className={cx(s.toast)}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
        >
          {current.tone === 'info' ? <IconInfo size={18} /> : <IconCheckCircle size={18} />}
          <p className={s.message}>{current.message}</p>
          {current.action && (
            <button
              type="button"
              className={s.action}
              onClick={() => {
                current.action?.onClick();
                dismiss(current.id);
              }}
            >
              {current.action.label}
            </button>
          )}
          <button type="button" className={s.close} aria-label={t('dismiss')} onClick={() => dismiss(current.id)}>
            <IconClose size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
