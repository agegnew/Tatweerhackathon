'use client';

// Who is signed in and what they may open: GET /v1/me, then GET /v1/me/memberships (the effective permissions of every
// ACTIVE membership). The session cookie is shared by the three apps on this origin, so signing in or out anywhere does
// it everywhere; nothing about the session is stored in this app except in memory.
// Access is re-read on focus, every 60 s while the tab is visible, and after any 403 PERMISSION_DENIED, so a revoked
// member loses the workspace quickly. The API still enforces everything: hiding is only UX.
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AccessContext, User } from '@liwa/api-client';
import { adoptUserLocale, onLocaleChange } from '@liwa/i18n';
import { api, errorStatus } from './api';
import { clearBusinessNames } from './business-names';
import { clearBizStorage } from './storage';

export type SessionStatus = 'checking' | 'signed-in' | 'signed-out' | 'error';

/** Why there is no session: never signed in, the session ended while the app was open, or the person signed out. */
export type SignedOutReason = 'none' | 'expired' | 'user';

export interface SessionValue {
  status: SessionStatus;
  me: User | null;
  access: AccessContext | null;
  /** The failure behind status 'error' (network or server). */
  error: unknown;
  signedOutReason: SignedOutReason;
  /** Re-read /me and /me/memberships (after sign-in). Resolves with the new status. */
  refresh: () => Promise<SessionStatus>;
  /** Re-read /me/memberships only. Resolves with the new access (null when signed out or failed). */
  refreshAccess: () => Promise<AccessContext | null>;
  /** POST /auth/logout, forget this app's data, go to sign-in. */
  signOut: (options?: { next?: string }) => Promise<void>;
  /** Replace the user after PATCH /v1/me. */
  updateMe: (user: User) => void;
}

const SessionContext = createContext<SessionValue | null>(null);

interface State {
  status: SessionStatus;
  me: User | null;
  access: AccessContext | null;
  error: unknown;
  signedOutReason: SignedOutReason;
}

const ACCESS_INTERVAL_MS = 60_000;
const FOCUS_THROTTLE_MS = 5_000;

export function SessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: 'checking', me: null, access: null, error: null, signedOutReason: 'none' });
  const statusRef = useRef<SessionStatus>('checking');
  const accessInFlight = useRef<Promise<AccessContext | null> | null>(null);
  const lastAccessAt = useRef(0);
  /** The account the in-memory caches belong to. */
  const cacheOwner = useRef<string | null>(null);

  useEffect(() => {
    statusRef.current = state.status;
  }, [state.status]);

  const markSignedOut = useCallback((reason: SignedOutReason) => {
    accessInFlight.current = null;
    // Every in-memory cache of the account goes with the session (biz-core §2.4).
    clearBusinessNames();
    cacheOwner.current = null;
    setState({ status: 'signed-out', me: null, access: null, error: null, signedOutReason: reason });
  }, []);

  const refresh = useCallback(async (): Promise<SessionStatus> => {
    try {
      const me = (await api.get<{ data: User }>('/me', { quiet: true })).data;
      const access = (await api.get<{ data: AccessContext }>('/me/memberships', { quiet: true })).data;
      lastAccessAt.current = Date.now();
      // Another account on this device (signed in elsewhere on the shared cookie): drop the previous one's caches.
      if (cacheOwner.current !== me.id) clearBusinessNames();
      cacheOwner.current = me.id;
      adoptUserLocale(me.locale);
      setState({ status: 'signed-in', me, access, error: null, signedOutReason: 'none' });
      return 'signed-in';
    } catch (err) {
      if (errorStatus(err) === 401) {
        clearBusinessNames();
        cacheOwner.current = null;
        setState((s) => ({ status: 'signed-out', me: null, access: null, error: null, signedOutReason: s.status === 'signed-in' ? 'expired' : s.signedOutReason }));
        return 'signed-out';
      }
      setState((s) => ({ ...s, status: s.status === 'signed-in' ? 'signed-in' : 'error', error: err }));
      return statusRef.current === 'signed-in' ? 'signed-in' : 'error';
    }
  }, []);

  const refreshAccess = useCallback((): Promise<AccessContext | null> => {
    if (accessInFlight.current) return accessInFlight.current;
    const run = (async () => {
      try {
        const access = (await api.get<{ data: AccessContext }>('/me/memberships', { quiet: true })).data;
        lastAccessAt.current = Date.now();
        setState((s) => (s.status === 'signed-in' ? { ...s, access } : s));
        return access;
      } catch (err) {
        if (errorStatus(err) === 401 && statusRef.current === 'signed-in') markSignedOut('expired');
        return null;
      } finally {
        accessInFlight.current = null;
      }
    })();
    accessInFlight.current = run;
    return run;
  }, [markSignedOut]);

  const signOut = useCallback(
    async (options: { next?: string } = {}) => {
      try {
        await api.post('/auth/logout', undefined, { quiet: true });
      } catch {
        // Already signed out (or offline): forgetting this app's data below is what matters on this device.
      }
      api.resetCsrf();
      clearBizStorage();
      clearBusinessNames();
      markSignedOut('user');
      router.replace(options.next ? `/sign-in?next=${encodeURIComponent(options.next)}` : '/sign-in');
    },
    [markSignedOut, router],
  );

  const updateMe = useCallback((me: User) => setState((s) => (s.status === 'signed-in' ? { ...s, me } : s)), []);

  // First read of the session.
  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Global API hooks: a 401 anywhere ends the session view; a 403 PERMISSION_DENIED re-reads the access.
  useEffect(() => {
    api.configure({
      onUnauthenticated: () => {
        if (statusRef.current === 'signed-in') markSignedOut('expired');
      },
      onForbidden: () => {
        void refreshAccess();
      },
    });
  }, [markSignedOut, refreshAccess]);

  // Keep access fresh: on focus, when the tab becomes visible, and every minute while it is visible.
  useEffect(() => {
    if (state.status !== 'signed-in') return;
    const maybeRefresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastAccessAt.current < FOCUS_THROTTLE_MS) return;
      void refreshAccess();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshAccess();
    }, ACCESS_INTERVAL_MS);
    window.addEventListener('focus', maybeRefresh);
    document.addEventListener('visibilitychange', maybeRefresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', maybeRefresh);
      document.removeEventListener('visibilitychange', maybeRefresh);
    };
  }, [state.status, refreshAccess]);

  // The chosen language follows the person to their other devices (failures are ignored: the cookie already applied).
  useEffect(() => {
    if (state.status !== 'signed-in') return;
    return onLocaleChange((locale) => {
      void api.patch('/me', { locale }, { quiet: true }).catch(() => undefined);
    });
  }, [state.status]);

  const value = useMemo<SessionValue>(
    () => ({ ...state, refresh, refreshAccess, signOut, updateMe }),
    [state, refresh, refreshAccess, signOut, updateMe],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside <SessionProvider>');
  return ctx;
}

/** A new account's placeholder name ("Liwa visitor" / "زائر ليوا"): ask for a real one. */
export function isPlaceholderName(name: string | null | undefined): boolean {
  const n = (name ?? '').trim();
  return !n || n === 'Liwa visitor' || n === 'زائر ليوا';
}
