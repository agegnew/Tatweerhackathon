'use client';

// A coarse shared clock (15 s) for derived states: "Live" vs "Scheduled" vs "Ended", "Until sunset" chips. Render
// stays pure (no Date.now() in render); null on the server and during hydration, the current time after that.
import { useSyncExternalStore } from 'react';

const TICK_MS = 15_000;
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

/** Current time in ms, refreshed every 15 s while mounted (null on the server). */
export function useClock(): number | null {
  return useSyncExternalStore<number | null>(subscribe, getSnapshot, getServerSnapshot);
}

/** The time now, for event handlers and async actions (render code uses useClock instead). */
export function currentTime(): number {
  return Date.now();
}
