'use client';

// The phone top bar of a screen below the tab-bar level (rulings §5: in standalone mode the in-app back arrow is the
// only way back, so every non-root screen shows one).
//
// - Section pages reached from the More sheet (Profile, Locations, Team, Offers, Reports …) get it automatically: the
//   shell shows "‹ Home" instead of the business switcher, and the section name once the page heading scrolls away.
// - Any page can set its own, e.g. a detail page:
//     useTopBar({ backHref: `/${businessId}/orders`, backLabel: t('backToOrders'), title: t('order') });
//   `onBack` runs on tap (call `e.preventDefault()` to stay, e.g. to ask about unsaved changes first).
//   Pass `false` to keep the business switcher on a section page.
// Desktop (≥ 1024 px) has no top bar: there the side nav is always visible.
import { createContext, useContext, useEffect, useRef, type MouseEvent } from 'react';

export interface TopBarConfig {
  /** In-app path the back arrow opens (Next <Link>, basePath-relative), e.g. `/${businessId}/orders`. */
  backHref: string;
  /** Short name of where back goes ("Orders"). Shown beside the arrow and read as "Back to Orders". */
  backLabel: string;
  /** Short screen title, shown in the bar once the page's own heading has scrolled out of view. */
  title?: string;
  /** Runs before navigating back; `e.preventDefault()` cancels it. */
  onBack?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

/** What a page asked for: its own bar, `false` (keep the switcher) or nothing (the shell decides). */
export type TopBarRequest = TopBarConfig | false | null;

interface TopBarSlot {
  set: (request: TopBarRequest) => void;
}

const TopBarContext = createContext<TopBarSlot | null>(null);

/** Mounted by the workspace shell. */
export const TopBarProvider = TopBarContext.Provider;

/**
 * Sets the top bar while the calling page is mounted (cleared on unmount). Outside the workspace shell it does
 * nothing, so shared components may call it.
 */
export function useTopBar(config: TopBarConfig | false | null | undefined): void {
  const slot = useContext(TopBarContext);
  const onBackRef = useRef(config ? config.onBack : undefined);
  useEffect(() => {
    onBackRef.current = config ? config.onBack : undefined;
  });

  const off = config === false;
  const backHref = config ? config.backHref : undefined;
  const backLabel = config ? config.backLabel : undefined;
  const title = config ? config.title : undefined;
  const guarded = !!(config && config.onBack);

  useEffect(() => {
    if (!slot) return;
    if (off) slot.set(false);
    else if (backHref && backLabel) {
      slot.set({
        backHref,
        backLabel,
        title,
        onBack: guarded ? (e) => onBackRef.current?.(e) : undefined,
      });
    } else slot.set(null);
    return () => slot.set(null);
  }, [slot, off, backHref, backLabel, title, guarded]);
}
