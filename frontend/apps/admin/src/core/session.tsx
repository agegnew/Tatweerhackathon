'use client';

// Who is signed in and which regions they administer. The session is the shared HttpOnly cookie (no token in storage);
// `GET /v1/me` decides signed in or not, `GET /v1/me/memberships` gives the region grants (effective permissions) and
// `GET /v1/regions` the names and time zones. Grants are re-read on focus, when the tab becomes visible, every 60 s and
// after any 403 PERMISSION_DENIED, so a revoked grant is noticed within a minute (admin-ops §2.4).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AccessContext, Region, User } from '@liwa/api-client';
import { adoptUserLocale, onLocaleChange } from '@liwa/i18n';
import { api, isApiError } from './api';

export type SessionStatus = 'checking' | 'signed-out' | 'ready' | 'error';
export type RegionGrant = AccessContext['regionMemberships'][number];

export interface SessionValue {
  status: SessionStatus;
  me: User | null;
  access: AccessContext | null;
  regions: Region[];
  /** The failure behind status 'error' (network, 5xx). */
  error: unknown;
  /** The session ended while the app was open (401 SESSION_EXPIRED / SESSION_REQUIRED). */
  expired: boolean;
  /** Bumps every time the grants are re-read, so region screens can compare before and after. */
  accessVersion: number;
  /** Load (or reload) me, grants and regions: after sign-in, or "Try again". */
  refresh: () => Promise<void>;
  /** Re-read the grants only. */
  refreshAccess: () => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

/** Session storage keys of this app (cleared on sign-out; never localStorage.clear(), which would empty the cart). */
export const STORAGE_PREFIX = 'liwa.admin.';

const REGIONS_TTL_MS = 5 * 60_000;
let regionsCache: { at: number; data: Region[] } | null = null;

async function loadRegions(force = false): Promise<Region[]> {
  if (!force && regionsCache && Date.now() - regionsCache.at < REGIONS_TTL_MS) return regionsCache.data;
  const res = await api.get<{ data: Region[] }>('/regions', { query: { limit: 100 }, quiet: true });
  regionsCache = { at: Date.now(), data: res.data };
  return res.data;
}

function clearAppStorage() {
  for (const store of [globalThis.sessionStorage]) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k?.startsWith(STORAGE_PREFIX)) keys.push(k);
      }
      keys.forEach((k) => store.removeItem(k));
    } catch {
      // Storage blocked: nothing to clear.
    }
  }
}

const isSignedOutError = (err: unknown) => isApiError(err) && err.status === 401 && (err.code === 'SESSION_REQUIRED' || err.code === 'SESSION_EXPIRED');

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('checking');
  const [me, setMe] = useState<User | null>(null);
  const [access, setAccess] = useState<AccessContext | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [error, setError] = useState<unknown>(undefined);
  const [expired, setExpired] = useState(false);
  const [accessVersion, setAccessVersion] = useState(0);
  const statusRef = useRef<SessionStatus>('checking');
  const loadSeq = useRef(0);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const signedOut = useCallback((wasExpired: boolean) => {
    setMe(null);
    setAccess(null);
    setExpired(wasExpired);
    setStatus('signed-out');
  }, []);

  const refresh = useCallback(async () => {
    const mine = ++loadSeq.current;
    try {
      const meRes = await api.get<{ data: User }>('/me', { quiet: true });
      const [accessRes, regionList] = await Promise.all([
        api.get<{ data: AccessContext }>('/me/memberships', { quiet: true }),
        loadRegions().catch(() => regionsCache?.data ?? []),
      ]);
      if (mine !== loadSeq.current) return;
      setMe(meRes.data);
      setAccess(accessRes.data);
      setRegions(regionList);
      setError(undefined);
      setExpired(false);
      setAccessVersion((v) => v + 1);
      setStatus('ready');
      adoptUserLocale(meRes.data.locale);
    } catch (err) {
      if (mine !== loadSeq.current) return;
      if (isSignedOutError(err)) {
        signedOut(false);
        return;
      }
      setError(err);
      setStatus('error');
    }
  }, [signedOut]);

  const refreshAccess = useCallback(async () => {
    if (statusRef.current !== 'ready') return;
    try {
      const res = await api.get<{ data: AccessContext }>('/me/memberships', { quiet: true });
      setAccess(res.data);
      setAccessVersion((v) => v + 1);
    } catch (err) {
      if (isSignedOutError(err)) signedOut(true);
      // Network and server errors: keep the last known grants; the next refresh tries again.
    }
  }, [signedOut]);

  const signOut = useCallback(async () => {
    try {
      await api.post('/auth/logout', undefined, { quiet: true });
    } catch {
      // Already signed out, or offline: the local state is cleared either way.
    } finally {
      api.resetCsrf();
      clearAppStorage();
      loadSeq.current++;
      signedOut(false);
    }
  }, [signedOut]);

  // Global API hooks: an expired session anywhere sends the person to sign in; a 403 re-reads the grants.
  useEffect(() => {
    api.configure({
      onUnauthenticated: (err) => {
        if (isSignedOutError(err) && statusRef.current === 'ready') {
          api.resetCsrf();
          signedOut(true);
        }
      },
      onForbidden: () => {
        void refreshAccess();
      },
    });
  }, [refreshAccess, signedOut]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  // Keep the grants fresh while the app is open.
  useEffect(() => {
    if (status !== 'ready') return;
    const visible = () => document.visibilityState === 'visible';
    let last = Date.now();
    const kick = () => {
      if (!visible() || Date.now() - last < 5000) return;
      last = Date.now();
      void refreshAccess();
    };
    const timer = window.setInterval(() => {
      if (visible()) {
        last = Date.now();
        void refreshAccess();
      }
    }, 60_000);
    window.addEventListener('focus', kick);
    document.addEventListener('visibilitychange', kick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', kick);
      document.removeEventListener('visibilitychange', kick);
    };
  }, [status, refreshAccess]);

  // Remember the chosen language on the account (best effort), so it follows the person to other devices.
  useEffect(
    () =>
      onLocaleChange((locale) => {
        if (statusRef.current === 'ready') void api.patch('/me', { locale }, { quiet: true }).catch(() => undefined);
      }),
    [],
  );

  const value = useMemo<SessionValue>(
    () => ({ status, me, access, regions, error, expired, accessVersion, refresh, refreshAccess, signOut }),
    [status, me, access, regions, error, expired, accessVersion, refresh, refreshAccess, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession must be used inside <SessionProvider>');
  return s;
}

/** "Mariam" from "Mariam Al Mansouri"; null when there is no name. */
export function firstName(me: User | null): string | null {
  return me?.displayName?.trim().split(/\s+/)[0] || null;
}

/** The region record for an id, if it is active (inactive regions are absent from GET /v1/regions). */
export function regionById(regions: Region[], regionId: string): Region | undefined {
  return regions.find((r) => r.id === regionId);
}
