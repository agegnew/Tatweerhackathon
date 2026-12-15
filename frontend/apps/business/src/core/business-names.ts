'use client';

// Names and statuses of the member's businesses for the picker, the switcher and /start. /v1/me/memberships carries
// only ids (gap G8), so each business is read with GET /businesses/{id}/management (member-only; 404 for anyone else).
// Kept in memory for this page session: a read older than a minute is shown at once but read again (a status changes
// when the review team decides), and everything is forgotten on sign-out (clearBusinessNames, called by the session).
import { useEffect, useState } from 'react';
import type { Business } from '@liwa/api-client';
import { api } from './api';

type Entry = { status: 'ok'; business: Business; at: number } | { status: 'error'; error: unknown; at: number };

/** How long a loaded business counts as fresh. */
const FRESH_MS = 60_000;

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Entry>>();
/** Bumped on sign-out: a read that started before it never lands in the cache of the next account. */
let generation = 0;

function load(id: string): Promise<Entry> {
  const hit = cache.get(id);
  if (hit?.status === 'ok' && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit);
  let p = inflight.get(id);
  if (!p) {
    const gen = generation;
    p = api
      .get<{ data: Business }>(`/businesses/${id}/management`, { quiet: true })
      .then(
        (r): Entry => ({ status: 'ok', business: r.data, at: Date.now() }),
        (error: unknown): Entry => {
          // A failed re-read keeps the last good copy (still better than an error row); a first read fails.
          const last = cache.get(id);
          return last?.status === 'ok' ? last : { status: 'error', error, at: Date.now() };
        },
      )
      .then((entry) => {
        if (gen === generation) {
          cache.set(id, entry);
          inflight.delete(id);
        }
        return entry;
      });
    inflight.set(id, p);
  }
  return p;
}

/** Remember a business already loaded elsewhere (the workspace), so the switcher shows it at once. */
export function primeBusinessName(business: Business): void {
  cache.set(business.id, { status: 'ok', business, at: Date.now() });
}

/** The last loaded copy of a business, fresh or not (instant names in the skeleton shell); never fetches. */
export function peekBusiness(id: string): Business | undefined {
  const hit = cache.get(id);
  return hit?.status === 'ok' ? hit.business : undefined;
}

/** Sign-out (or the session ended): forget every business of this account. */
export function clearBusinessNames(): void {
  generation += 1;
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
    byId: ready ? state.byId : Object.fromEntries(ids.map((id) => [id, peekBusiness(id)])),
    failed: ready ? state.failed : {},
    loading: !ready,
    retry: () => setAttempt((n) => n + 1),
  };
}
