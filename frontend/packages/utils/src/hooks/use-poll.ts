'use client';

// Polling for live status (there is no push channel: checkout/payment state, stamps, rewards, box orders).
// - One request at a time, each with its own AbortController; a newer answer always wins.
// - Paused while the tab is hidden; on becoming visible or coming back online it fetches at once.
// - Stops when `until(data)` is true, after `maxMs`, or when `enabled` turns false. Never shows success from local state:
//   `data` is always the last server answer.
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';

export interface PollTick {
  /** Number of completed requests since (re)start. */
  tick: number;
  /** Milliseconds since (re)start. */
  elapsedMs: number;
  /** Consecutive failures. */
  failures: number;
}

export interface PollOptions<T> {
  /** Delay between requests (ms), or a function for backoff, e.g. `({ elapsedMs }) => (elapsedMs > 180_000 ? 5000 : 2000)`. */
  intervalMs: number | ((tick: PollTick) => number);
  /** Default true. Turning it off stops polling (and aborts the request in flight). */
  enabled?: boolean;
  /** Restart from scratch when this changes (e.g. the checkout id). */
  key?: unknown;
  /** Stop once this returns true for an answer (e.g. a terminal status). */
  until?: (data: T) => boolean;
  /** Stop after this long (ms) since (re)start. */
  maxMs?: number;
  /** Default true. */
  pauseWhenHidden?: boolean;
  /** Called with every successful answer. */
  onData?: (data: T) => void;
  /** Called with every failure (not with aborts). */
  onError?: (error: unknown) => void;
}

export interface PollState<T> {
  data: T | undefined;
  /** Last failure; cleared by the next success. */
  error: unknown;
  /** Consecutive failures (show "Connection lost, retrying…" after 3). */
  failures: number;
  /** When `data` last arrived (ms epoch), for "updated 2 s ago". */
  updatedAt: number | undefined;
  /** True until the first answer or failure. */
  loading: boolean;
  /** Why polling stopped: a terminal answer, the time limit, or still running (null). */
  stopped: 'until' | 'timeout' | null;
  /** Fetch now (also restarts a stopped poll). */
  refresh: () => void;
}

const isAbort = (e: unknown) => e instanceof Error && e.name === 'AbortError';

/** `const { data } = usePoll((signal) => api.get(`/checkouts/${id}`, { signal }), { intervalMs: 2000, until: isTerminal })`. */
export function usePoll<T>(fn: (signal: AbortSignal) => Promise<T>, options: PollOptions<T>): PollState<T> {
  const { enabled = true, key } = options;
  const initial = (): Omit<PollState<T>, 'refresh'> => ({
    data: undefined,
    error: undefined,
    failures: 0,
    updatedAt: undefined,
    loading: enabled,
    stopped: null,
  });
  const [state, setState] = useState(initial);
  const [restart, setRestart] = useState(0);
  // A new key is a different resource: drop the old answer during render (no stale flash of the previous one).
  const [shownKey, setShownKey] = useState(key);
  if (!Object.is(shownKey, key)) {
    setShownKey(key);
    setState(initial());
  }
  const kick = useRef<(() => void) | null>(null);

  const run = useEffectEvent((signal: AbortSignal) => fn(signal));
  const intervalFor = useEffectEvent((t: PollTick) =>
    typeof options.intervalMs === 'function' ? options.intervalMs(t) : options.intervalMs,
  );
  const isDone = useEffectEvent((data: T) => options.until?.(data) ?? false);
  const maxMs = useEffectEvent(() => options.maxMs);
  const pauseHidden = useEffectEvent(() => options.pauseWhenHidden ?? true);
  const notifyData = useEffectEvent((data: T) => options.onData?.(data));
  const notifyError = useEffectEvent((error: unknown) => options.onError?.(error));

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let inFlight = false;
    let stopped = false;
    let seq = 0;
    let tick = 0;
    let failures = 0;
    const startedAt = Date.now();

    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden' && pauseHidden();
    const clear = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const schedule = () => {
      clear();
      if (cancelled || stopped || hidden()) return;
      const elapsedMs = Date.now() - startedAt;
      const limit = maxMs();
      if (limit !== undefined && elapsedMs >= limit) {
        stopped = true;
        setState((s) => ({ ...s, stopped: 'timeout', loading: false }));
        return;
      }
      timer = setTimeout(go, Math.max(250, intervalFor({ tick, elapsedMs, failures })));
    };
    const go = () => {
      clear();
      if (cancelled || stopped) return;
      if (inFlight) controller?.abort();
      const mine = ++seq;
      controller = new AbortController();
      inFlight = true;
      run(controller.signal).then(
        (data) => {
          if (cancelled || mine !== seq) return;
          inFlight = false;
          tick++;
          failures = 0;
          const done = isDone(data);
          if (done) stopped = true;
          setState({ data, error: undefined, failures: 0, updatedAt: Date.now(), loading: false, stopped: done ? 'until' : null });
          notifyData(data);
          schedule();
        },
        (error: unknown) => {
          if (cancelled || mine !== seq) return;
          inFlight = false;
          if (isAbort(error)) return;
          tick++;
          failures++;
          setState((s) => ({ ...s, error, failures, loading: false }));
          notifyError(error);
          schedule();
        },
      );
    };
    const wake = () => {
      if (!hidden() && !stopped && !inFlight) go();
    };

    kick.current = () => {
      stopped = false;
      go();
    };
    go();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      cancelled = true;
      clear();
      controller?.abort();
      kick.current = null;
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [enabled, key, restart]);

  const refresh = useCallback(() => {
    if (kick.current) kick.current();
    else setRestart((n) => n + 1);
  }, []);

  return { ...state, loading: enabled && state.loading, refresh };
}
