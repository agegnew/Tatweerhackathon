'use client';

// A small data hook for client-side reads: loading / data / error, abort on unmount or key change, manual reload,
// optional silent refetch when the tab regains focus. Keys must start with the business id for business data, so a
// business switch (the provider remounts with key=businessId) never shows another business's numbers.
import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { isAbortError } from '@liwa/api-client';

export interface QueryState<T> {
  data: T | undefined;
  error: unknown;
  /** True only while there is no data yet (first load, after a key change, or retrying after an error). */
  loading: boolean;
  /** True while any request is in flight (including a reload that keeps the current data on screen). */
  fetching: boolean;
  /** Re-run the request; keeps the current data on screen while it runs. */
  reload: () => void;
  /** Replace the data locally (e.g. with a mutation's response). */
  setData: (next: SetStateAction<T | undefined>) => void;
}

export interface QueryOptions {
  /** Refetch silently when the window regains focus or the tab becomes visible (at most every 10 s). */
  refetchOnFocus?: boolean;
  /** Called with every failure (except a cancelled request). */
  onError?: (err: unknown) => void;
}

interface Result<T> {
  /** The request (key + attempt) this result answers. */
  req: string;
  key: string;
  data: T | undefined;
  error: unknown;
}

/**
 * `useQuery(key, (signal) => api.get(...))`. Pass `null` as the key to skip (e.g. no permission): then data stays
 * undefined and loading is false.
 */
export function useQuery<T>(key: string | null, fn: (signal: AbortSignal) => Promise<T>, options: QueryOptions = {}): QueryState<T> {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<Result<T> | null>(null);
  const fnRef = useRef(fn);
  const optsRef = useRef(options);
  const keyRef = useRef(key);
  const lastRun = useRef(0);

  useEffect(() => {
    fnRef.current = fn;
    optsRef.current = options;
    keyRef.current = key;
  });

  useEffect(() => {
    if (key === null) return;
    const req = `${key}#${nonce}`;
    const controller = new AbortController();
    lastRun.current = Date.now();
    fnRef.current(controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        setResult({ req, key, data: value, error: null });
      },
      (err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setResult((prev) => ({ req, key, data: prev?.key === key ? prev.data : undefined, error: err }));
        optsRef.current.onError?.(err);
      },
    );
    return () => controller.abort();
  }, [key, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), [setNonce]);

  const setData = useCallback(
    (next: SetStateAction<T | undefined>) =>
      setResult((prev) => {
        const k = keyRef.current ?? '';
        const base = prev && prev.key === k ? prev : { req: '', key: k, data: undefined, error: null };
        const data = typeof next === 'function' ? (next as (p: T | undefined) => T | undefined)(base.data) : next;
        return { ...base, data, error: null };
      }),
    [setResult],
  );

  useEffect(() => {
    if (!options.refetchOnFocus || key === null) return;
    const onFocus = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRun.current < 10_000) return;
      setNonce((n) => n + 1);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [options.refetchOnFocus, key]);

  const req = key === null ? null : `${key}#${nonce}`;
  const sameKey = key !== null && result?.key === key;
  const data = sameKey ? result!.data : undefined;
  // An error belongs to the attempt that produced it: "Try again" shows the loading state, not the old error.
  const error = sameKey && result!.req === req ? result!.error : null;
  const fetching = req !== null && result?.req !== req;
  return {
    data,
    error,
    loading: fetching && data === undefined,
    fetching,
    reload,
    setData,
  };
}
