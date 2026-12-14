'use client';

// Names and statuses of the member's businesses for the picker and the switcher. /v1/me/memberships carries only ids
// (gap G8), so each business is read once with GET /businesses/{id}/management (member-only; 404 for anyone else).
// Kept in memory for this page session; cleared on sign-out.
import { useEffect, useState } from 'react';
import type { Business } from '@liwa/api-client';
import { api } from './api';

type Entry = { status: 'ok'; business: Business } | { status: 'error'; error: unknown };

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Entry>>();

function load(id: string): Promise<Entry> {
  const hit = cache.get(id);
  if (hit?.status === 'ok') return Promise.resolve(hit);
  let p = inflight.get(id);
  if (!p) {
    p = api
      .get<{ data: Business }>(`/businesses/${id}/management`, { quiet: true })
      .then(
        (r): Entry => ({ status: 'ok', business: r.data }),
        (error: unknown): Entry => ({ status: 'error', error }),
      )
      .then((entry) => {
        cache.set(id, entry);
        inflight.delete(id);
        return entry;
      });
    inflight.set(id, p);
  }
  return p;
}

/** Remember a business already loaded elsewhere (the workspace), so the switcher shows it at once. */
export function primeBusinessName(business: Business): void {
  cache.set(business.id, { status: 'ok', business });
}

export function clearBusinessNames(): void {
  cache.clear();
  inflight.clear();
}

export interface BusinessNames {
  /** Loaded businesses by id. */
  byId: Record<string, Business | undefined>;
  /** Ids whose read failed. */
  failed: Record<string, unknown>;
  loading: boolean;
  retry: () => void;
}

/** Reads every listed business in parallel (skeleton rows meanwhile). */
export function useBusinessNames(ids: readonly string[]): BusinessNames {
  const key = ids.join(',');
  const [state, setState] = useState<{ key: string; byId: Record<string, Business | undefined>; failed: Record<string, unknown> }>(() => ({
    key: '',
    byId: {},
    failed: {},
  }));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const list = key ? key.split(',') : [];
    if (attempt > 0) list.forEach((id) => cache.get(id)?.status === 'error' && cache.delete(id));
    void Promise.all(list.map((id) => load(id).then((e) => [id, e] as const))).then((entries) => {
      if (cancelled) return;
      const byId: Record<string, Business | undefined> = {};
      const failed: Record<string, unknown> = {};
      for (const [id, e] of entries) {
        if (e.status === 'ok') byId[id] = e.business;
        else failed[id] = e.error;
      }
      setState({ key, byId, failed });
    });
    return () => {
      cancelled = true;
    };
  }, [key, attempt]);

  const ready = state.key === key;
  return {
    byId: ready ? state.byId : Object.fromEntries(ids.map((id) => [id, (cache.get(id) as { business?: Business } | undefined)?.business])),
    failed: ready ? state.failed : {},
    loading: !ready,
    retry: () => setAttempt((n) => n + 1),
  };
}
