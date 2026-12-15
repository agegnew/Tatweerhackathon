'use client';

// App-feel pieces shared by Explore, the store, the product page, Live Liwa and the events screens: a back pill with a
// 44px hit area, a sticky bottom action bar above the tab bar, skeletons, an inline error with "Try again" and a
// support reference, a confirmation toast above the tab bar, the open/closed line, "Here until" for temporary stalls,
// and the Posts · Events segmented control. Logical CSS only, so Arabic mirrors.
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useDescribeError, useFormat, useLocale, useT } from '@liwa/i18n';
import { hoursToday, weekdayIn } from '@liwa/utils';
import { ApiError } from '@/core/api';
import { ICON_FLIP_RTL, IconCheckCircle, IconChevronLeft, IconStar } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useMinuteClock } from './clock';
import { discoveryCopy } from './copy';
import { isOpen, type Branch, type Business } from './data';
import { dayMonth, LIWA_TZ } from './dates';
import k from './kit.module.css';

export function BackLink({ href, label, className }: { href: string; label: string; className?: string }) {
  return (
    <Link href={href} className={`${k.back} ${className ?? ''}`}>
      <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
      <span className={k.backLabel}>{label}</span>
    </Link>
  );
}

/** The screen's primary action, pinned above the tab bar on phones (safe-area aware); inline from 900px. */
export function StickyBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`${k.stickyBar} ${className ?? ''}`} data-floating-bar>
      {children}
    </div>
  );
}

/** Grey placeholder blocks while a screen loads, announced once to screen readers. */
export function Skeletons({ heights, label, radius }: { heights: number[]; label?: string; radius?: number }) {
  const t = useT();
  return (
    <div className={u.stack} aria-busy="true">
      <p className={u.srOnly} role="status">
        {label ?? t('ui.loading')}
      </p>
      {heights.map((h, i) => (
        <div key={i} className={u.skeleton} style={{ height: h, borderRadius: radius }} />
      ))}
    </div>
  );
}

/**
 * An error in plain words, "Try again" when it helps, and a support reference. `title` is the screen's headline
 * ("Live Liwa could not be loaded."), followed by the cause in plain words; `message` replaces the cause.
 */
export function ErrorNote({ error, title, message, onRetry }: { error?: unknown; title?: string; message?: string | null; onRetry?: () => void }) {
  const t = useT();
  const describe = useDescribeError();
  const described = error ? describe(error) : null;
  const text = message ?? described?.title;
  if (!text && !title) return null;
  const reference = error instanceof ApiError && error.requestId ? error.requestId.slice(0, 8) : undefined;
  return (
    <div className={`${u.error} ${k.errorNote}`} role="alert">
      {title && <p className={k.errorTitle}>{title}</p>}
      {text && <p>{text}</p>}
      {(onRetry || reference) && (
        <span className={k.errorFoot}>
          {onRetry && (
            <button type="button" className={`${u.textButton} ${k.errorRetry}`} onClick={onRetry}>
              {t('ui.retry')}
            </button>
          )}
          {reference && <span className={u.caption}>{t('ui.reference', { id: reference })}</span>}
        </span>
      )}
    </div>
  );
}

const TOAST_MS = 3200;

/** `const [toast, showToast] = useToast(); … showToast('Added to your order'); … {toast}`: confirmations only. */
export function useToast(): [ReactNode, (message: string) => void] {
  const [message, setMessage] = useState<{ id: number; text: string } | null>(null);

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [message]);

  const show = useCallback((text: string) => setMessage((m) => ({ id: (m?.id ?? 0) + 1, text })), []);

  const node = (
    <div className={k.toastRegion} role="status" aria-live="polite">
      {message && (
        <div key={message.id} className={k.toast}>
          <IconCheckCircle size={18} />
          <span>{message.text}</span>
        </div>
      )}
    </div>
  );
  return [node, show];
}

/** "HH:MM" wall-clock time in Liwa right now. */
function liwaClock(now: number): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: LIWA_TZ }).format(now);
}

/**
 * "Open until 9:00 PM", "Open now", or "Closed now" (with the next opening time when it is today or tomorrow).
 * Only an explicit `isOpenNow: true` is open.
 */
export function OpenState({ branch, className }: { branch: Pick<Branch, 'isOpenNow' | 'hours'> | undefined; className?: string }) {
  const t = useT(discoveryCopy);
  const f = useFormat();
  const now = useMinuteClock();
  if (!branch) return null;
  const open = isOpen(branch);
  let label: string;
  if (open) {
    const today = now === null ? undefined : hoursToday(branch.hours, LIWA_TZ, now);
    label = today ? t('open.until', { time: f.wallTime(today.closesLocal) }) : t('open.now');
  } else {
    label = t('open.closed');
    if (now !== null) {
      const today = hoursToday(branch.hours, LIWA_TZ, now);
      const tomorrow = branch.hours?.find((h) => h.weekday === (weekdayIn(LIWA_TZ, now) + 1) % 7);
      if (today && liwaClock(now) < today.opensLocal) label = t('open.opensToday', { time: f.wallTime(today.opensLocal) });
      else if (tomorrow) label = t('open.opensTomorrow', { time: f.wallTime(tomorrow.opensLocal) });
    }
  }
  return (
    <span className={`${k.openState} ${className ?? ''}`} data-open={open}>
      <span className={open ? u.openDot : u.closedDot} />
      {label}
    </span>
  );
}

/** "Here until 1 Feb" for a temporary stall with an end date (UAE date of the instant the API stores). */
export function StallUntil({ branch, className }: { branch: Pick<Branch, 'kind' | 'validUntil'> | undefined; className?: string }) {
  const t = useT(discoveryCopy);
  const { locale } = useLocale();
  if (!branch || branch.kind !== 'TEMPORARY' || !branch.validUntil) return null;
  return <span className={className}>{t('stall.hereUntil', { date: dayMonth(branch.validUntil, locale) })}</span>;
}

/** "Posts · Events" at the top of /feed and /events (design §7.3: one desktop "Live" link, events reached from here). */
export function LiveSegments({ active }: { active: 'posts' | 'events' }) {
  const t = useT(discoveryCopy);
  return (
    <nav className={k.segments} aria-label={t('segments.label')}>
      <Link href="/feed" className={k.segment} aria-current={active === 'posts' ? 'page' : undefined}>
        {t('segments.posts')}
      </Link>
      <Link href="/events" className={k.segment} aria-current={active === 'events' ? 'page' : undefined}>
        {t('segments.events')}
      </Link>
    </nav>
  );
}

/** "★ 4.8 (12)": the shop's average from verified-purchase reviews. Nothing until it has one. */
export function RatingBadge({ business, className }: { business: Pick<Business, 'ratingAverage' | 'ratingCount'>; className?: string }) {
  const t = useT(discoveryCopy);
  const f = useFormat();
  if (!business.ratingCount || business.ratingAverage === null || business.ratingAverage === undefined) return null;
  const avg = f.number(business.ratingAverage, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (
    <span className={`${k.rating} ${className ?? ''}`} role="img" aria-label={t('rating', { avg, count: business.ratingCount })}>
      <IconStar size={14} fill="currentColor" className={k.ratingStar} />
      <strong>{avg}</strong>
      <span className={k.ratingCount}>({f.number(business.ratingCount)})</span>
    </span>
  );
}
