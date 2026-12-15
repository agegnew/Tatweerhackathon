'use client';

// Small app-feel pieces shared by the pay, claim, wallet and order screens (the customer core has no BackLink, sticky
// action bar or toast yet): a back pill with a 44px hit area, a sticky bottom action bar above the tab bar, an inline
// error with "Try again" and a support reference, the offline note for money buttons, and a confirmation toast.
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useDescribeError, useT } from '@liwa/i18n';
import { ApiError } from '@/core/api';
import { cleanName } from '@/core/format';
import { ICON_FLIP_RTL, IconCheckCircle, IconChevronLeft } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import s from './pay.module.css';

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className={s.back}>
      <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
      {label}
    </Link>
  );
}

/** The screen's primary action, pinned above the tab bar on phones (safe-area aware); a plain block on desktop. */
export function ActionBar({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className={s.actionBar}>
      {note}
      {children}
    </div>
  );
}

/** Grey placeholder blocks while a screen loads, announced once to screen readers. */
export function Skeletons({ heights, label }: { heights: number[]; label: string }) {
  return (
    <div className={u.stack} aria-busy="true">
      <p className={u.srOnly} role="status">
        {label}
      </p>
      {heights.map((h, i) => (
        <div key={i} className={u.skeleton} style={{ height: h }} />
      ))}
    </div>
  );
}

/**
 * An error in plain words (or `message` when the screen has better words for it), a "Try again" when it helps, and
 * the first 8 characters of the request id so support can find it.
 */
export function ErrorNote({ error, message, onRetry }: { error?: unknown; message?: string | null; onRetry?: () => void }) {
  const t = useT();
  const describe = useDescribeError();
  const described = error ? describe(error) : null;
  const text = message ?? described?.title;
  if (!text) return null;
  const reference = error instanceof ApiError && error.requestId ? error.requestId.slice(0, 8) : undefined;
  return (
    <div className={`${u.error} ${s.errorNote}`} role="alert">
      <p>{text}</p>
      {(onRetry || reference) && (
        <span className={s.errorFoot}>
          {onRetry && (
            <button type="button" className={`${u.textButton} ${s.errorRetry}`} onClick={onRetry}>
              {t('ui.retry')}
            </button>
          )}
          {reference && <span className={u.caption}>{t('ui.reference', { id: reference })}</span>}
        </span>
      )}
    </div>
  );
}

/** Shown under a money button while Liwa is unreachable (the button itself is disabled). */
export function OfflineNote({ online }: { online: boolean }) {
  const t = useT();
  if (online) return null;
  return (
    <p className={`${u.small} ${s.offlineNote}`} role="status">
      {t('ui.reconnectToPay')}
    </p>
  );
}

const TOAST_MS = 4000;

/** `const [toast, showToast] = useToast(); … showToast('Added AED 100.00'); … {toast}` — confirmations only. */
export function useToast(): [ReactNode, (message: string) => void] {
  const [message, setMessage] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [message, nonce]);

  const show = useCallback((text: string) => {
    setMessage(text);
    setNonce((n) => n + 1);
  }, []);

  const node = (
    <div className={s.toastRegion} role="status" aria-live="polite">
      {message && (
        <div key={nonce} className={s.toast}>
          <IconCheckCircle size={18} />
          <span>{message}</span>
        </div>
      )}
    </div>
  );
  return [node, show];
}

/** A business or product name without the seed's "Demo " prefix, in the reader's language. */
export function displayName(name: { en?: string | null; ar?: string | null } | string | null | undefined, locale: string): string {
  if (!name) return '';
  if (typeof name === 'string') return cleanName(name);
  const picked = locale === 'ar' ? name.ar?.trim() || name.en : name.en?.trim() || name.ar;
  return cleanName(picked ?? '');
}
