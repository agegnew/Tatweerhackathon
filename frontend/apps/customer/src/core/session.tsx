'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, ApiError, resetCsrf } from './api';

export interface Me {
  id: string;
  displayName: string | null;
  locale: string;
}

interface Session {
  me: Me | null;
  /** True until the first /me answer arrives. */
  checking: boolean;
  refresh: () => Promise<Me | null>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [checking, setChecking] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await api.get<{ data: Me }>('/me');
      setMe(res.data);
      return res.data;
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      setMe(null);
      return null;
    } finally {
      setChecking(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      resetCsrf();
      setMe(null);
    }
  }, []);

  useEffect(() => {
    let live = true;
    api
      .get<{ data: Me }>('/me')
      .then(
        (res) => live && setMe(res.data),
        () => live && setMe(null),
      )
      .finally(() => live && setChecking(false));
    return () => {
      live = false;
    };
  }, []);

  const value = useMemo(() => ({ me, checking, refresh, signOut }), [me, checking, refresh, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession must be used inside <SessionProvider>');
  return s;
}

export function firstName(me: Me | null): string {
  return me?.displayName?.trim().split(/\s+/)[0] ?? 'You';
}
