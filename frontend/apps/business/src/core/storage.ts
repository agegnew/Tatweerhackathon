// Web storage is shared by the three apps on one origin. The business app only ever touches keys under `liwa.biz.`
// (the visitor's cart and passport keys must survive a merchant sign-out). Storage can be blocked (private mode):
// every call is best-effort.

const PREFIX = 'liwa.biz.';

type Area = 'local' | 'session';

function store(area: Area): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return area === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readBiz(key: string, area: Area = 'session'): string | null {
  try {
    return store(area)?.getItem(PREFIX + key) ?? null;
  } catch {
    return null;
  }
}

export function writeBiz(key: string, value: string, area: Area = 'session'): void {
  try {
    store(area)?.setItem(PREFIX + key, value);
  } catch {
    // Storage full or blocked: the value is only a convenience.
  }
}

export function removeBiz(key: string, area: Area = 'session'): void {
  try {
    store(area)?.removeItem(PREFIX + key);
  } catch {
    // Ignore.
  }
}

/** Sign-out: forget every business-app key in both storages (never the visitor's keys). */
export function clearBizStorage(): void {
  for (const area of ['local', 'session'] as const) {
    const s = store(area);
    if (!s) continue;
    try {
      const keys: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k?.startsWith(PREFIX)) keys.push(k);
      }
      keys.forEach((k) => s.removeItem(k));
    } catch {
      // Ignore.
    }
  }
}

/** Last opened business (only its id), for the "Last opened" mark on the picker. */
export const LAST_BUSINESS_KEY = 'last';
/** Name of a business the member just lost access to, shown once on the picker. */
export const LOST_BUSINESS_KEY = 'lost';
