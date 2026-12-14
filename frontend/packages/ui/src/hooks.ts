'use client';

// Media hooks. The server (and the first client render) answer `false`, so markup never depends on them during
// hydration; prefer CSS media queries for layout and use these only for behaviour.
import { useCallback, useSyncExternalStore } from 'react';

/** True while the media query matches. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Business and admin switch to the side navigation and side sheets at 1024px (the customer app keeps 900px). */
export function useIsDesktop(min = 1024): boolean {
  return useMedia(`(min-width: ${min}px)`);
}

export function useReducedMotion(): boolean {
  return useMedia('(prefers-reduced-motion: reduce)');
}
