'use client';

import { useSyncExternalStore } from 'react';

function useMedia(query: string, serverValue: boolean): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/** The layout switches from bottom sheet + tab bar to side panel + top bar at 900px (ui.module.css). */
export function useIsDesktop(): boolean {
  return useMedia('(min-width: 900px)', false);
}

export function useReducedMotion(): boolean {
  return useMedia('(prefers-reduced-motion: reduce)', false);
}

export function useViewportHeight(): number {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener('resize', onChange);
      return () => window.removeEventListener('resize', onChange);
    },
    () => window.innerHeight,
    () => 844,
  );
}
