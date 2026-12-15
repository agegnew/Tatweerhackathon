// Fragment secrets (cust-pay §0.1, §9): the QR opens /pay#<token> and the receipt claim /claim#<token>. Browsers never
// send a fragment to a server or in a Referer, and this module takes it out of the visible URL at once and keeps it in
// sessionStorage (per tab), so it survives the sign-in round trip but never lands in a path, a ?next= or a log.
// Never send these values to analytics and never render them.

export const PAY_TOKEN_KEY = 'liwa.pay.token';
export const CLAIM_TOKEN_KEY = 'liwa.claim.token';
const BOUND_PREFIX = 'liwa.pay.bound.';
const STAMP_SEEN_PREFIX = 'liwa.stamp.seen.';

/** Real tokens are 43 base64url characters; accept the same alphabet, 16–512 long. */
const TOKEN_RE = /^[A-Za-z0-9_-]{16,512}$/;

/** Pure: the token from a pasted `…/pay#abc`, `…/claim#abc`, `#abc` or bare `abc`; null when it isn't one. */
export function extractToken(input: string | null | undefined): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;
  const hash = raw.lastIndexOf('#');
  let candidate = hash >= 0 ? raw.slice(hash + 1) : raw;
  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    return null;
  }
  candidate = candidate.trim();
  return TOKEN_RE.test(candidate) ? candidate : null;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null; // storage blocked (private mode, embedded browser)
  }
}

export function readSecret(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function storeSecret(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch {
    // Without storage the token only lives in memory for this page view.
  }
}

export function clearSecret(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // nothing to clear
  }
}

/**
 * Browser only: take the token from the URL fragment (then strip the fragment so the secret leaves the address bar
 * and the history entry), else the one saved earlier in this tab. Returns null when there is none.
 */
export function takeFragmentSecret(key: string, cleanPath: string): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (hash) {
    const token = extractToken(hash);
    window.history.replaceState(null, '', cleanPath);
    if (token) {
      storeSecret(key, token);
      return token;
    }
  }
  return readSecret(key);
}

export type BoundAs = 'user' | 'guest';

/** How this tab claimed a checkout. The API does not say who the payer is (gap G3), so we remember it. */
export function readBoundAs(checkoutId: string): BoundAs | null {
  const v = readSecret(BOUND_PREFIX + checkoutId);
  return v === 'user' || v === 'guest' ? v : null;
}

export function storeBoundAs(checkoutId: string, value: BoundAs): void {
  storeSecret(BOUND_PREFIX + checkoutId, value);
}

/**
 * "Completed stamp appears once" (FE-017): remember that this tab saw the stamp pending, so the card animates only on
 * the change to AWARDED, and only once. Returns true exactly once per order, at that change.
 */
export function stampJustAwarded(orderId: string, stampStatus: string | undefined): boolean {
  const key = STAMP_SEEN_PREFIX + orderId;
  const seen = readSecret(key);
  if (stampStatus !== 'AWARDED') {
    if (stampStatus && seen !== 'shown') storeSecret(key, 'pending');
    return false;
  }
  if (seen === 'pending') {
    storeSecret(key, 'shown');
    return true;
  }
  if (!seen) storeSecret(key, 'shown');
  return false;
}
