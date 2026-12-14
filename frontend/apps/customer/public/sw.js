/* Liwa customer service worker (FE-040). Hand-written; registered by src/core/pwa.tsx in production only.
 *
 * Policy (deliberately small):
 * - API responses (/v1/*) are NEVER cached or touched, and neither is any page: navigations go to the network, and
 *   only when the network fails do they get the offline page. Prices, payments and stamps are always live.
 * - Cached: hashed build files (/_next/static, cache-first), photos/icons/vendor files (stale-while-revalidate), and the
 *   /offline page with the build files it needs (precached at install).
 * - Never handled: non-GET requests, other origins (map tiles, routing), /business, /admin, /health, /internal, /v1,
 *   React Server Component requests. No background sync, no request queue, no push.
 *
 * Bump VERSION whenever this file changes. Emergency kill: see the end of this file.
 */
const VERSION = 'v2';
const STATIC_CACHE = 'liwa-static'; // hashed file names: safe to keep across deploys (trimmed below)
const OFFLINE_CACHE = 'liwa-offline-' + VERSION;
const OFFLINE_URL = '/offline';
const OFFLINE_ASSETS = ['/manifest.webmanifest', '/icons/icon-192.png'];
const STATIC_LIMIT = 250;

const BYPASS = [/^\/business(\/|$)/, /^\/admin(\/|$)/, /^\/v1(\/|$)/, /^\/api(\/|$)/, /^\/health(\/|$)/, /^\/internal(\/|$)/];
const SWR = [/^\/photos\//, /^\/icons\//, /^\/vendor\//];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(OFFLINE_CACHE);
      const res = await fetch(OFFLINE_URL, { cache: 'no-store', credentials: 'omit' });
      if (!res.ok) throw new Error('offline page unavailable: ' + res.status);
      const html = await res.clone().text();
      await cache.put(OFFLINE_URL, res);
      // The build files the offline page loads (scripts, styles, fonts), so it renders and hydrates offline.
      const assets = new Set(OFFLINE_ASSETS);
      for (const match of html.matchAll(/\/_next\/static\/[^"'\s)\\]+/g)) assets.add(match[0]);
      await Promise.all(
        [...assets].map(async (url) => {
          try {
            const r = await fetch(url, { credentials: 'omit' });
            if (r.ok) await cache.put(url, r);
          } catch {
            // One missing file must not block the install: the page HTML alone still explains what happened.
          }
        }),
      );
      // Safe to take over at once: nothing this worker does depends on the page's build (no cached pages or API).
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, OFFLINE_CACHE]);
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith('liwa-') && !keep.has(n)).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR') {
    // Sign-out hygiene. The caches never hold personal data, but start clean anyway.
    event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith('liwa-')).map((n) => caches.delete(n)))));
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS.some((re) => re.test(url.pathname))) return;
  if (request.headers.get('RSC') === '1' || url.searchParams.has('_rsc')) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request, url));
    return;
  }
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (SWR.some((re) => re.test(url.pathname))) {
    event.respondWith(staleWhileRevalidate(request, event));
  }
});

/** Pages always come from the network. If there is no network at all, show the offline page (never a cached page). */
async function navigate(request, url) {
  try {
    return await fetch(request);
  } catch (err) {
    if (url.pathname === OFFLINE_URL) {
      const cached = await caches.match(OFFLINE_URL, { cacheName: OFFLINE_CACHE });
      if (cached) return cached;
      throw err;
    }
    // Redirect so the address bar and the app agree on the page; "Try again" returns to `from`. The fragment (the
    // checkout/claim token of /pay#… and /claim#…) rides along as the offline page's own fragment: client-side only,
    // never in the query, so it cannot reach a server log.
    const from = url.pathname + url.search;
    return Response.redirect(OFFLINE_URL + '?from=' + encodeURIComponent(from) + url.hash, 302);
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    const copy = res.clone();
    caches.open(STATIC_CACHE).then(async (cache) => {
      await cache.put(request, copy);
      await trim(cache, STATIC_LIMIT);
    });
  }
  return res;
}

async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then(async (res) => {
      if (res.ok && res.type === 'basic') {
        await cache.put(request, res.clone());
        await trim(cache, STATIC_LIMIT);
      }
      return res;
    })
    .catch(() => undefined);
  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  const res = await refresh;
  return res || Response.error();
}

/** Drop the oldest entries (insertion order) above `limit`. */
async function trim(cache, limit) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i += 1) await cache.delete(keys[i]);
}

/* Emergency kill (if a bad worker ever ships): replace this whole file with
 *   self.addEventListener('install', () => self.skipWaiting());
 *   self.addEventListener('activate', (e) => e.waitUntil((async () => {
 *     for (const n of await caches.keys()) if (n.startsWith('liwa-')) await caches.delete(n);
 *     await self.registration.unregister();
 *     for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
 *   })()));
 * /sw.js is served with Cache-Control: no-cache, so phones pick it up on their next visit. Per device: open any page
 * with ?sw=off (src/core/pwa.tsx unregisters the worker and clears the liwa-* caches).
 */
