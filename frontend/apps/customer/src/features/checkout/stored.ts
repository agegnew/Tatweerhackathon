'use client';

// Small JSON values kept in this browser (localStorage) or this tab (sessionStorage), read through
// useSyncExternalStore so the server render and the first client render agree (both see null), and every component
// that reads a key re-renders when it changes. Used for the checkout resume entry, the reorder notes and the Liwa Box
// selection. Storage can be unavailable (private mode, blocked cookies): reads then return null and writes do nothing.
import { useSyncExternalStore } from 'react';
import { newIdempotencyKey } from '@/core/api';

export type StorageArea = 'local' | 'session';

const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: unknown }>();

function storage(area: StorageArea): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return area === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStored<T>(area: StorageArea, key: string): T | null {
  const s = storage(area);
  if (!s) return null;
  let raw: string | null = null;
  try {
    raw = s.getItem(key);
  } catch {
    raw = null;
  }
  const id = `${area}:${key}`;
  const hit = cache.get(id);
  if (hit && hit.raw === raw) return hit.value as T | null;
  let value: T | null = null;
  try {
    value = raw ? (JSON.parse(raw) as T) : null;
  } catch {
    value = null;
  }
  cache.set(id, { raw, value });
  return value;
}

export function writeStored<T>(area: StorageArea, key: string, value: T | null): void {
  const s = storage(area);
  if (!s) return;
  try {
    if (value === null) s.removeItem(key);
    else s.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or privacy mode: the flow still works, it just cannot resume after a reload.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The stored value for `key` (null when absent, while rendering on the server, or when `key` is null). */
export function useStored<T>(area: StorageArea, key: string | null): T | null {
  return useSyncExternalStore(
    subscribe,
    () => (key ? readStored<T>(area, key) : null),
    () => null,
  );
}

/**
 * One Idempotency-Key per request body: the same body (a retry, a double tap) reuses the key so the server replays
 * instead of repeating; any change to the body gets a new key (re-using a key with another body is a 409). Call
 * `reset()` after the server has definitively answered "no" (a 4xx) or after a cancel, so the next attempt is new.
 * Create it once per screen with `useState(createIntentKey)`.
 */
export interface IntentKey {
  keyFor: (body: unknown) => string;
  reset: () => void;
}

export function createIntentKey(): IntentKey {
  let current: { hash: string; key: string } | null = null;
  return {
    keyFor(body) {
      const hash = JSON.stringify(body);
      if (current?.hash !== hash) current = { hash, key: newIdempotencyKey() };
      return current.key;
    },
    reset() {
      current = null;
    },
  };
}
