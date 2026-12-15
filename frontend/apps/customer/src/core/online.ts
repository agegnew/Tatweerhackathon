'use client';

// Is Liwa reachable? `navigator.onLine` plus what our own requests saw: core/api.ts calls reportNetwork(false) when
// fetch() itself fails (no answer at all) and reportNetwork(true) on any answer, even an error status. A phone on
// Wi-Fi without internet reports navigator.onLine === true, so the request signal matters.
//
// Recovery: a phone that stays on Wi-Fi/cellular never fires `online` (navigator.onLine never went false), and a page
// with its pay button disabled sends no more requests. So while Liwa looks unreachable but the device says it is
// online, a tiny probe (`GET /health/ready`, never cached, the service worker bypasses /health) runs every few
// seconds, and at once when the tab becomes visible or focused. Any answer means reachable again. The probe runs only
// while something is subscribed (the offline banner, pay buttons) and stops as soon as Liwa answers.
import { useSyncExternalStore } from 'react';

const PROBE_URL = '/health/ready';
const PROBE_EVERY_MS = 5000;
const PROBE_TIMEOUT_MS = 4000;

let reachable = true;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

let probeTimer: ReturnType<typeof setTimeout> | undefined;
let probing = false;

function cancelProbe(): void {
  if (probeTimer !== undefined) clearTimeout(probeTimer);
  probeTimer = undefined;
}

/** Probe only while it can change something: unreachable, someone listening, the device online, the tab visible. */
function shouldProbe(): boolean {
  return (
    !reachable &&
    listeners.size > 0 &&
    typeof navigator !== 'undefined' &&
    navigator.onLine &&
    typeof document !== 'undefined' &&
    document.visibilityState !== 'hidden'
  );
}

function scheduleProbe(delay = PROBE_EVERY_MS): void {
  cancelProbe();
  if (!shouldProbe()) return;
  probeTimer = setTimeout(() => {
    probeTimer = undefined;
    void probe();
  }, delay);
}

async function probe(): Promise<void> {
  if (probing || !shouldProbe()) return;
  probing = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    await fetch(PROBE_URL, { cache: 'no-store', credentials: 'omit', signal: controller.signal });
    reportNetwork(true); // any answer, even 503: the server is reachable again
  } catch {
    // Still no answer: try again on the next tick.
  } finally {
    clearTimeout(timer);
    probing = false;
    scheduleProbe();
  }
}

/** Called by the transport: `false` when a request got no answer, `true` when one did. */
export function reportNetwork(ok: boolean): void {
  if (reachable === ok) return;
  reachable = ok;
  if (ok) cancelProbe();
  else scheduleProbe();
  notify();
}

// Window/document listeners are shared and attached while at least one component is subscribed.
const onOnline = () => {
  reachable = true;
  cancelProbe();
  notify();
};
const onOffline = () => {
  cancelProbe();
  notify();
};
/** Back on the tab or the window: check right away instead of waiting for the next tick. */
const onWake = () => {
  if (shouldProbe()) {
    cancelProbe();
    void probe();
  }
};

/** Subscribe to reachability changes (useOnline() does this for components). Returns the unsubscribe function. */
export function subscribeOnline(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
  }
  if (!reachable && probeTimer === undefined && !probing) scheduleProbe();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      cancelProbe();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    }
  };
}

/** Snapshot for components; the server (and the first client render) assume online. */
export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine && reachable;
}

/** True when Liwa looks reachable. Disable pay/confirm/redeem buttons while it is false. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}
