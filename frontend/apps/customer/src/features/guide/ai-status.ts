'use client';

// Is the AI guide usable right now?
//  - Switched on at all: `GET /v1/features` → `{ aiGuide }` (read once per page load). If that route does not exist
//    (404, an older API) or fails, the entry points stay visible and a 503 from the guide is handled where it happens.
//  - Resting: after a real 503 the entry points look muted and Plan my day skips the AI for 2 minutes
//    (sessionStorage, so it holds across pages but not across browser sessions).
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '@/core/api';

const DOWN_KEY = 'liwa.ai.downUntil';
const EVENT = 'liwa-ai-status';

/** Fallback when sessionStorage is unavailable (private mode). */
let memoryDownUntil = 0;

export function markAiDown(ms = 120_000): void {
  try {
    sessionStorage.setItem(DOWN_KEY, String(Date.now() + ms));
  } catch {
    // Private mode: the pause only lasts until this page reloads.
    memoryDownUntil = Date.now() + ms;
  }
  window.dispatchEvent(new Event(EVENT));
  // Wake the subscribers again when the pause ends.
  window.setTimeout(() => window.dispatchEvent(new Event(EVENT)), ms + 50);
}

function downUntil(): number {
  try {
    const raw = sessionStorage.getItem(DOWN_KEY);
    return Math.max(raw ? Number(raw) || 0 : 0, memoryDownUntil);
  } catch {
    return memoryDownUntil;
  }
}

export function isAiDown(): boolean {
  if (typeof window === 'undefined') return false;
  return Date.now() < downUntil();
}

function subscribeDown(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** True while the guide rests after a 503 (false on the server). */
export function useAiDown(): boolean {
  return useSyncExternalStore(subscribeDown, isAiDown, () => false);
}

// ---------- Feature switch (GET /v1/features) ----------

type Availability = 'unknown' | 'on' | 'off';

let availability: Availability = 'unknown';
let requested = false;
const listeners = new Set<() => void>();

function setAvailability(next: Availability): void {
  if (availability === next) return;
  availability = next;
  listeners.forEach((l) => l());
}

function loadFeatures(): void {
  if (requested) return;
  requested = true;
  api
    .get<{ data?: { aiGuide?: unknown } }>('/features')
    .then((res) => setAvailability(res?.data?.aiGuide === false ? 'off' : 'on'))
    // 404/405 (route not deployed) or offline: show the guide and let a 503 speak for itself.
    .catch(() => setAvailability('on'));
}

function subscribeAvailability(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/**
 * 'on' | 'off' | 'unknown' (before the answer). Launchers wait for 'on' so they never flash and vanish; flows that act
 * on a tap (Plan my day) treat 'unknown' as on.
 */
export function useAiAvailability(): Availability {
  useEffect(loadFeatures, []);
  return useSyncExternalStore(subscribeAvailability, () => availability, () => 'unknown');
}

/** False only when the API says the guide is switched off. */
export function useAiEnabled(): boolean {
  return useAiAvailability() !== 'off';
}
