'use client';

// "Ask Liwa" entry points. One rule for where they show (by path), three looks:
//   topbar    desktop top bar button (the top bar itself only shows from 900px)
//   floating  phones: a frosted "Ask" pill in the map's top row on Explore, an ink pill above the tab bar elsewhere
// Hidden where the visitor must keep focus or a sticky bar owns the bottom: Plan my day (it has its own AI), sign-in,
// checkout and cart, paying and claiming, Liwa Box, QR screens (passport code, rewards, visit). useGuide().open()
// still works there (Plan my day's follow-up chips use it).
import { usePathname } from 'next/navigation';
import { useT } from '@liwa/i18n';
import { IconSparkle } from '@/core/ui/icons';
import { isImmersive } from '@/core/ui/site-shell';
import u from '@/core/ui/ui.module.css';
import { useAiAvailability, useAiDown } from './ai-status';
import { guideCopy } from './copy';
import { useGuide } from './guide-provider';
import { GuidePanel } from './guide-panel';
import s from './guide.module.css';

/** These routes and everything under them. */
const HIDDEN = ['/plan', '/sign-in', '/checkout', '/cart', '/pay', '/claim', '/box', '/passport/code', '/visit'] as const;
/**
 * Only the screens under these: the lists show the launcher; a reward's QR screen and an order's receipt (shown to the
 * stall, its price and reference must stay uncovered) do not.
 */
const HIDDEN_BELOW = ['/rewards/', '/orders/'] as const;

/** True where no Ask Liwa launcher shows. */
export function isLauncherHidden(path: string): boolean {
  return HIDDEN.some((p) => path === p || path.startsWith(`${p}/`)) || HIDDEN_BELOW.some((p) => path.startsWith(p));
}

export function AskLiwaLauncher({ variant }: { variant: 'topbar' | 'floating' }) {
  const g = useGuide();
  const t = useT(guideCopy);
  const path = usePathname() ?? '/';
  const availability = useAiAvailability();
  const resting = useAiDown();
  const pending = g.pendingSince !== null;

  if (!g.available || availability !== 'on' || isLauncherHidden(path)) return null;

  const label = resting ? t('launcherResting') : t('launcherLabel');
  const common = {
    type: 'button' as const,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': g.isOpen,
    // The aria-label is the whole accessible name, so the unread state goes into it (the dot itself is decoration).
    'aria-label': g.unread ? `${label}. ${t('unread')}` : label,
    onClick: () => g.open(),
  };
  const icon = (size: number) => (
    <span className={s.launchIcon} data-pending={pending || undefined}>
      <IconSparkle size={size} />
    </span>
  );
  const dot = g.unread ? <span className={s.unreadDot} aria-hidden="true" /> : null;

  if (variant === 'topbar') {
    return (
      <button {...common} className={`${u.btn} ${u.btnSecondary} ${u.btnSmall} ${s.topbarButton} ${resting ? s.resting : ''}`}>
        {icon(18)}
        {/* Icon only from 900 to 1199px, like the shell's other right-group buttons (the aria-label keeps the name). */}
        <span className={u.topbarLabel} aria-hidden="true">
          {t('askLiwa')}
        </span>
        {dot}
      </button>
    );
  }

  if (isImmersive(path)) {
    return (
      <button {...common} className={`${s.pillTop} ${resting ? s.resting : ''}`}>
        {icon(18)}
        <span aria-hidden="true">{t('ask')}</span>
        {dot}
      </button>
    );
  }

  return (
    <>
      <button {...common} className={`${s.fab} ${resting ? s.resting : ''}`}>
        {icon(20)}
        <span aria-hidden="true">{t('askLiwa')}</span>
        {dot}
      </button>
      {/* Extra room at the end of the page (in flow, after <main>), so the pill never covers the last row. */}
      <div className={s.fabSpace} aria-hidden="true" />
    </>
  );
}

/** The overlay slot of the site shell: the phone launcher plus the guide sheet. */
export function AskLiwa() {
  return (
    <>
      <AskLiwaLauncher variant="floating" />
      <GuidePanel />
    </>
  );
}

/** Explore's "nothing matches" hook: hand the search words to the guide. Renders nothing when the guide is off. */
export function AskLiwaAbout({ query, className }: { query: string; className?: string }) {
  const g = useGuide();
  const t = useT(guideCopy);
  const availability = useAiAvailability();
  const q = query.trim();
  if (!g.available || availability !== 'on' || !q) return null;
  return (
    <button type="button" className={`${u.textButton} ${s.askAbout} ${className ?? ''}`} onClick={() => g.open({ question: q })}>
      <IconSparkle size={16} />
      <span>{t('askAbout', { query: q.length > 60 ? `${q.slice(0, 57)}…` : q })}</span>
    </button>
  );
}
