'use client';

// A slow shared clock (once a minute) for "until 4:45 PM today", "Happening now" and dropping posts that just ended.
// Null during server render and hydration, so no time-dependent text is ever part of the server HTML.
import { useSyncExternalStore } from 'react';

const TICK_MS = 60_000;
let current = 0;
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    current = Date.now();
    timer = setInterval(() => {
      current = Date.now();
      listeners.forEach((l) => l());
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

function getSnapshot(): number {
  if (current === 0) current = Date.now();
  return current;
}

const getServerSnapshot = (): number | null => null;

/** Current time in ms, refreshed every minute (null on the server and during hydration). */
export function useMinuteClock(): number | null {
  return useSyncExternalStore<number | null>(subscribe, getSnapshot, getServerSnapshot);
}
