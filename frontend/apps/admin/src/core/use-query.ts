'use client';

// Small read hook for admin screens: one request at a time (aborted on change or unmount), the last answer always wins,
// and a background refresh keeps the current data on screen (no skeleton flash). Queues pass `fresh: true` to refetch
// on focus and every 60 s while the tab is visible (admin-ops §2.8 "Freshness").
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { isAbortError } from '@liwa/api-client';

export interface QueryState<T> {
  data: T | undefined;
  /** Last failure; cleared by the next success. */
  error: unknown;
  /** True only while there is nothing to show yet. */
  loading: boolean;
  /** A background refresh is running. */
  refreshing: boolean;
  /** Fetch again, keeping the current data on screen. */
  reload: () => void;
  /** Local change after a mutation (optimistic removal, the server's answer to a write). */
  setData: (update: (current: T | undefined) => T | undefined) => void;
}

export interface QueryOptions {
  /** Refetch when the tab becomes visible or the window gets focus, and every `pollMs` (default 60 s) while visible. */
  fresh?: boolean;
  pollMs?: number;
}

interface Snapshot<T> {
  key: string | null;
  data: T | undefined;
  error: unknown;
  loading: boolean;
  refreshing: boolean;
}

/** `key` names the resource (null = skip); a new key drops the old answer at once. */
export function useQuery<T>(key: string | null, fn: (signal: AbortSignal) => Promise<T>, options: QueryOptions = {}): QueryState<T> {
  const fresh = options.fresh ?? false;
  const pollMs = options.pollMs ?? 60_000;
  const [snap, setSnap] = useState<Snapshot<T>>(() => ({ key, data: undefined, error: undefined, loading: key !== null, refreshing: false }));
  const [nonce, setNonce] = useState(0);
  // A different resource: reset during render, so the previous one never flashes.
  if (snap.key !== key) setSnap({ key, data: undefined, error: undefined, loading: key !== null, refreshing: false });

  const run = useEffectEvent((signal: AbortSignal) => fn(signal));
  const seq = useRef(0);

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const mine = ++seq.current;
    Promise.resolve()
      .then(() => {
        if (!controller.signal.aborted) setSnap((s) => (s.key === key && s.data !== undefined ? { ...s, refreshing: true } : s));
        return run(controller.signal);
      })
      .then(
        (data) => {
          if (mine !== seq.current || controller.signal.aborted) return;
          setSnap({ key, data, error: undefined, loading: false, refreshing: false });
        },
        (error: unknown) => {
          if (mine !== seq.current || controller.signal.aborted || isAbortError(error)) return;
          setSnap((s) => (s.key === key ? { ...s, error, loading: false, refreshing: false } : s));
        },
      );
    return () => controller.abort();
  }, [key, nonce]);

  useEffect(() => {
    if (!fresh || key === null) return;
    const visible = () => document.visibilityState === 'visible';
    let last = Date.now();
    const kick = () => {
      // Focus and visibility often fire together: one refetch.
      if (!visible() || Date.now() - last < 2000) return;
      last = Date.now();
      setNonce((n) => n + 1);
    };
    const timer = window.setInterval(() => {
      if (visible()) {
        last = Date.now();
        setNonce((n) => n + 1);
      }
    }, pollMs);
    document.addEventListener('visibilitychange', kick);
    window.addEventListener('focus', kick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', kick);
      window.removeEventListener('focus', kick);
    };
  }, [fresh, key, pollMs]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const setData = useCallback((update: (current: T | undefined) => T | undefined) => setSnap((s) => ({ ...s, data: update(s.data) })), []);

  const current = snap.key === key ? snap : { data: undefined, error: undefined, loading: key !== null, refreshing: false };
  return { data: current.data, error: current.error, loading: current.loading, refreshing: current.refreshing, reload, setData };
}

/** Cursor list with "Load more": the first page reloads like useQuery; later pages append. */
export interface ListState<T> extends Omit<QueryState<T[]>, 'setData'> {
  nextCursor: string | null;
  loadingMore: boolean;
  moreError: unknown;
  loadMore: () => void;
  setItems: (update: (items: T[]) => T[]) => void;
}

export function useList<T>(
  key: string | null,
  fetchPage: (cursor: string | undefined, signal: AbortSignal) => Promise<{ data: T[]; page?: { nextCursor: string | null } }>,
  options: QueryOptions = {},
): ListState<T> {
  const first = useQuery<{ items: T[]; nextCursor: string | null }>(
    key,
    async (signal) => {
      const res = await fetchPage(undefined, signal);
      return { items: res.data, nextCursor: res.page?.nextCursor ?? null };
    },
    options,
  );
  const [more, setMore] = useState<{ busy: boolean; error: unknown }>({ busy: false, error: undefined });
  const fetchRef = useRef(fetchPage);
  useEffect(() => {
    fetchRef.current = fetchPage;
  });
  const setFirst = first.setData;
  const cursor = first.data?.nextCursor ?? null;

  function loadMore() {
    if (!cursor || more.busy) return;
    setMore({ busy: true, error: undefined });
    fetchRef.current(cursor, new AbortController().signal).then(
      (res) => {
        setFirst((cur) => (cur ? { items: [...cur.items, ...res.data], nextCursor: res.page?.nextCursor ?? null } : cur));
        setMore({ busy: false, error: undefined });
      },
      (error: unknown) => setMore({ busy: false, error }),
    );
  }

  const setItems = useCallback((update: (items: T[]) => T[]) => setFirst((cur) => (cur ? { ...cur, items: update(cur.items) } : cur)), [setFirst]);

  return {
    data: first.data?.items,
    error: first.error,
    loading: first.loading,
    refreshing: first.refreshing,
    reload: first.reload,
    nextCursor: first.data?.nextCursor ?? null,
    loadingMore: more.busy,
    moreError: more.error,
    loadMore,
    setItems,
  };
}
