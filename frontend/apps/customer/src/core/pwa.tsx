'use client';

// Registers the service worker (public/sw.js) in production builds. Render <PwaRegister /> once, inside <body> of the
// root layout. It renders nothing. The worker never caches /v1 or pages (see public/sw.js), so there is no "update
// ready, reload?" prompt: a new worker takes over quietly and nothing on screen changes.
//
// Per-device kill switch: open any page with `?sw=off` (unregisters every worker, clears the liwa-* caches and keeps
// it off on this device); `?sw=on` turns it back on.
import { useEffect } from 'react';

const OFF_KEY = 'liwa.sw';

async function removeWorkers(): Promise<void> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((r) => r.unregister()));
  if ('caches' in window) {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('liwa-')).map((n) => caches.delete(n)));
  }
}

function readSwitch(): 'on' | 'off' | null {
  const value = new URLSearchParams(window.location.search).get('sw');
  return value === 'off' || value === 'on' ? value : null;
}

export function PwaRegister() {
  useEffect(() => {
    // Service workers exist only in secure contexts (https, localhost): not on a plain-http LAN demo.
    if (!('serviceWorker' in navigator)) return;
    const choice = readSwitch();
    try {
      if (choice === 'off') window.localStorage.setItem(OFF_KEY, 'off');
      if (choice === 'on') window.localStorage.removeItem(OFF_KEY);
    } catch {
      // Storage blocked: the query parameter still works for this visit.
    }
    let off = choice === 'off';
    try {
      off ||= window.localStorage.getItem(OFF_KEY) === 'off';
    } catch {
      // ignore
    }
    if (off || process.env.NODE_ENV !== 'production') {
      // Development never runs the worker (stale build files would hide changes); clean up one left from a build.
      void removeWorkers().catch(() => undefined);
      return;
    }
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
      // No worker: the app works the same online; only the offline page is missing.
    });
  }, []);
  return null;
}

/** Call on sign-out: asks the worker to clear its caches (they hold no personal data; this is hygiene). */
export function clearOfflineCaches(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR' });
}
