'use client';

// A cursor-paged public list (Live Liwa, events): the first page on mount, "Show more" appends the next page.
// Items are de-duplicated by id. A stale or garbled cursor (INVALID_CURSOR) silently restarts from the first page.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Page } from '@/core/api';

export interface PagedState<T> {
  items: T[];
  /** First page in flight. */
  loading: boolean;
  /** "Show more" in flight. */
  loadingMore: boolean;
  error: Error | undefined;
  /** Error of the last "Show more" (the loaded items stay). */
  moreError: Error | undefined;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
}

interface Store<T> {
  path: string | null;
  items: T[];
  next: string | null;
  loading: boolean;
  loadingMore: boolean;
  error?: Error;
  moreError?: Error;
}

const withCursor = (path: string, cursor: string) => `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`;

function merge<T extends { id: string }>(a: T[], b: T[]): T[] {
  const seen = new Set(a.map((x) => x.id));
  return [...a, ...b.filter((x) => !seen.has(x.id) && seen.add(x.id))];
}

export function usePaged<T extends { id: string }>(path: string | null): PagedState<T> {
  const [store, setStore] = useState<Store<T>>({ path, items: [], next: null, loading: path !== null, loadingMore: false });
  const [nonce, setNonce] = useState(0);
  const more = useRef<AbortController | null>(null);

  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    more.current?.abort();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starting a fetch is the external sync this effect exists for
    setStore((s) => ({ ...s, path, loading: true, error: undefined, moreError: undefined, ...(s.path === path ? {} : { items: [], next: null }) }));
    api
      .get<Page<T>>(path, { signal: controller.signal })
      .then((res) => setStore({ path, items: merge([], res.data), next: res.page?.nextCursor ?? null, loading: false, loadingMore: false }))
      .catch((error: Error) => {
        if (error.name !== 'AbortError') setStore({ path, items: [], next: null, loading: false, loadingMore: false, error });
      });
    return () => controller.abort();
  }, [path, nonce]);

  useEffect(() => () => more.current?.abort(), []);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const loadMore = useCallback(() => {
    if (!path || !store.next || store.loadingMore) return;
    const controller = new AbortController();
    more.current?.abort();
    more.current = controller;
    const cursor = store.next;
    setStore((s) => ({ ...s, loadingMore: true, moreError: undefined }));
    api
      .get<Page<T>>(withCursor(path, cursor), { signal: controller.signal })
      .then((res) => setStore((s) => (s.path === path ? { ...s, items: merge(s.items, res.data), next: res.page?.nextCursor ?? null, loadingMore: false } : s)))
      .catch((error: Error) => {
        if (error.name === 'AbortError') return;
        if (error instanceof ApiError && error.code === 'INVALID_CURSOR') {
          setNonce((n) => n + 1);
          return;
        }
        setStore((s) => ({ ...s, loadingMore: false, moreError: error }));
      });
  }, [path, store.next, store.loadingMore]);

  const current = store.path === path;
  return {
    items: current ? store.items : [],
    loading: path !== null && (!current || store.loading),
    loadingMore: current && store.loadingMore,
    error: current ? store.error : undefined,
    moreError: current ? store.moreError : undefined,
    hasMore: current && store.next !== null,
    loadMore,
    reload,
  };
}
