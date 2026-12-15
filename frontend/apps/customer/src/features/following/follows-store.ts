'use client';

// Which shops the signed-in visitor follows (GET/PUT/DELETE /v1/me/follows), shared by every Follow button on screen.
// There is no "am I following X" call on older APIs, so the store reads the whole list once per account (100 per page,
// following the cursor) and keeps it current: a tap flips the button at once and rolls back if the call fails.
// Keyed by the user id: another account (or signing out) drops the cache. Following never touches consent.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api, type Page } from '@/core/api';
import type { LocalizedText } from '@/core/format';
import { useSession } from '@/core/session';

/** A followed shop: the public Business DTO. */
export interface FollowedShop {
  id: string;
  regionId?: string;
  slug?: string;
  name: LocalizedText;
  category?: string;
  status?: string;
  ratingAverage?: number | null;
  ratingCount?: number;
}

interface State {
  userId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: unknown;
  /** Followed shop ids, in the API's order. */
  ids: readonly string[];
  shops: ReadonlyMap<string, FollowedShop>;
  pending: ReadonlySet<string>;
}

const EMPTY: State = { userId: null, status: 'idle', ids: [], shops: new Map(), pending: new Set() };
let state: State = EMPTY;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: State) {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => state;
const getServerSnapshot = () => EMPTY;

async function load(userId: string): Promise<void> {
  emit({ ...EMPTY, userId, status: 'loading' });
  try {
    const shops: FollowedShop[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 20; i++) {
      const q: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const res: Page<FollowedShop> = await api.get<Page<FollowedShop>>(`/me/follows?limit=100${q}`);
      shops.push(...res.data);
      cursor = res.page?.nextCursor ?? null;
      if (!cursor) break;
    }
    if (state.userId !== userId) return;
    emit({ ...state, status: 'ready', ids: shops.map((s) => s.id), shops: new Map(shops.map((s) => [s.id, s])), error: undefined });
  } catch (error) {
    if (state.userId === userId) emit({ ...state, status: 'error', error });
  }
}

function ensure(userId: string | null, force = false) {
  if (!userId) {
    if (state !== EMPTY) emit(EMPTY);
    return;
  }
  if (!force && state.userId === userId && state.status !== 'idle') return;
  if (loading && !force && state.userId === userId) return;
  const run = load(userId).finally(() => {
    if (loading === run) loading = null;
  });
  loading = run;
}

function withPending(id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(state.pending);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

/** Follow (PUT) or unfollow (DELETE). Both are safe to repeat. Throws the API error after rolling back. */
async function setFollowing(businessId: string, follow: boolean, shop?: FollowedShop): Promise<void> {
  const wasFollowing = state.ids.includes(businessId);
  const ids = follow ? (wasFollowing ? state.ids : [businessId, ...state.ids]) : state.ids.filter((x) => x !== businessId);
  const shops = new Map(state.shops);
  if (follow && shop) shops.set(businessId, shop);
  emit({ ...state, ids, shops, pending: withPending(businessId, true) });
  try {
    if (follow) await api.put(`/me/follows/${encodeURIComponent(businessId)}`);
    else await api.del(`/me/follows/${encodeURIComponent(businessId)}`);
    emit({ ...state, pending: withPending(businessId, false) });
  } catch (err) {
    const rolledBack = wasFollowing ? (state.ids.includes(businessId) ? state.ids : [businessId, ...state.ids]) : state.ids.filter((x) => x !== businessId);
    emit({ ...state, ids: rolledBack, pending: withPending(businessId, false) });
    throw err;
  }
}

export interface FollowsApi {
  status: 'signed-out' | 'loading' | 'ready' | 'error';
  error: unknown;
  ids: readonly string[];
  shop: (businessId: string) => FollowedShop | undefined;
  isFollowing: (businessId: string) => boolean;
  isPending: (businessId: string) => boolean;
  follow: (businessId: string, shop?: FollowedShop) => Promise<void>;
  unfollow: (businessId: string) => Promise<void>;
  reload: () => void;
}

export function useFollows(): FollowsApi {
  const { me, checking } = useSession();
  const userId = me?.id ?? null;
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!checking) ensure(userId);
  }, [userId, checking]);

  const reload = useCallback(() => ensure(userId, true), [userId]);
  const mine = snap.userId === userId;
  const status: FollowsApi['status'] =
    checking ? 'loading' : !userId ? 'signed-out' : !mine || snap.status === 'idle' || snap.status === 'loading' ? 'loading' : snap.status;
  const ids = mine ? snap.ids : EMPTY.ids;
  const pending = mine ? snap.pending : EMPTY.pending;
  const shops = mine ? snap.shops : EMPTY.shops;

  return {
    status,
    error: mine ? snap.error : undefined,
    ids,
    shop: (id) => shops.get(id),
    isFollowing: (id) => ids.includes(id),
    isPending: (id) => pending.has(id),
    follow: (id, shop) => setFollowing(id, true, shop),
    unfollow: (id) => setFollowing(id, false),
    reload,
  };
}
