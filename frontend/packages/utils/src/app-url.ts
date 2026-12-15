// Links between the three apps (customer `/`, business `/business`, admin `/admin`) on one origin in production and
// three ports in dev. Always render them as a plain <a href>, never next/link (which would add the current basePath).
// Set NEXT_PUBLIC_CUSTOMER_ORIGIN / _BUSINESS_ORIGIN / _ADMIN_ORIGIN in .env.development.local for dev; empty in production.

export type AppName = 'customer' | 'business' | 'admin';

// Module-local: Next replaces `process.env.NEXT_PUBLIC_*` at build time; this package has no Node types.
declare const process: { env: Record<string, string | undefined> };

const BASE_PATH: Record<AppName, string> = { customer: '', business: '/business', admin: '/admin' };

function origin(app: AppName): string {
  // Literal process.env reads so Next inlines them at build time.
  const v =
    app === 'customer'
      ? process.env.NEXT_PUBLIC_CUSTOMER_ORIGIN
      : app === 'business'
        ? process.env.NEXT_PUBLIC_BUSINESS_ORIGIN
        : process.env.NEXT_PUBLIC_ADMIN_ORIGIN;
  return (v ?? '').replace(/\/$/, '');
}

/** appUrl('customer', `/businesses/${id}`) → "/businesses/…"; appUrl('business', `/${id}/sell`) → "/business/…/sell". */
export function appUrl(app: AppName, path = '/'): string {
  const p = path.startsWith('/') ? path : `/${path}`;
  const base = BASE_PATH[app];
  let full: string;
  if (!base || p === base || p.startsWith(`${base}/`)) full = p;
  else full = p === '/' ? base : `${base}${p}`;
  return `${origin(app)}${full}`;
}

const PROBE_ORIGIN = 'https://next.invalid';

/**
 * A same-app relative path that is safe to redirect to after sign-in (`?next=`, `?from=`), else the fallback.
 * Rejects anything that is not a plain `/path`: protocol-relative `//host`, backslashes (`/\host`), and every ASCII
 * control character (the URL parser silently drops TAB/CR/LF, so `/\t/evil.example` would become `//evil.example`).
 * The result is then resolved against a probe origin and must stay on it; the normalized path, query and fragment
 * are returned.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || /[\u0000-\u001F\u007F\\]/.test(next)) return fallback;
  let url: URL;
  try {
    url = new URL(next, `${PROBE_ORIGIN}/`);
  } catch {
    return fallback;
  }
  if (url.origin !== PROBE_ORIGIN) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
