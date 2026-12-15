'use client';

// One shared 1-second clock for countdowns and "updated 2 s ago" lines. Null during server render and hydration
// (no time-dependent text in server HTML, so no hydration mismatch), then the current time, ticking once per second.
import { useSyncExternalStore } from 'react';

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
    }, 1000);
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

/** Current time in ms (null on the server / during hydration), updated every second while mounted. */
export function useNow(): number | null {
  return useSyncExternalStore<number | null>(subscribe, getSnapshot, getServerSnapshot);
}
