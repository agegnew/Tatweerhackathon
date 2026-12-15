'use client';

// How many in-app notices the signed-in visitor has not read yet (the bell dot, the Account tab dot and the Account row).
// One shared store: it reads GET /v1/me/notifications?limit=20 when the first badge mounts, when the window regains
// focus, every 60 s while the page is visible (a merchant's news lands within about 20 s), and at once on the
// `liwa:notifications-changed` event. Reads closer than 30 s apart are skipped unless forced.
// The count is `page.unreadCount` when the API sends it (backend A5); otherwise the unread items of the first page,
// shown as "20+" when the whole page is unread and there is more.
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '@/core/api';
import { useSession } from '@/core/session';
import type { InboxPage } from './types';

export const NOTIFICATIONS_CHANGED = 'liwa:notifications-changed';

/** Tell every badge that read states changed (after a mark-read or a new notice). */
export function notifyNotificationsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
}

interface State {
  userId: string | null;
  count: number;
  capped: boolean;
}

const EMPTY: State = { userId: null, count: 0, capped: false };
let state: State = EMPTY;
let fetchedAt = 0;
let inflight: AbortController | null = null;
let activeUser: string | null = null;
let stopWatching: (() => void) | null = null;
const listeners = new Set<() => void>();

const THROTTLE_MS = 30_000;
const POLL_MS = 60_000;
const PAGE = 20;

function emit(next: State) {
  if (next.userId === state.userId && next.count === state.count && next.capped === state.capped) return;
  state = next;
  listeners.forEach((l) => l());
}

async function refresh(force = false) {
  const userId = activeUser;
  if (!userId) return;
  if (!force && Date.now() - fetchedAt < THROTTLE_MS) return;
  fetchedAt = Date.now();
  inflight?.abort();
  const controller = new AbortController();
  inflight = controller;
  try {
    const res = await api.get<InboxPage>(`/me/notifications?limit=${PAGE}`, { signal: controller.signal });
    if (activeUser !== userId) return;
    const fromServer = res.page?.unreadCount;
    if (typeof fromServer === 'number') {
      emit({ userId, count: Math.max(0, fromServer), capped: false });
    } else {
      const count = res.data.filter((n) => !n.read).length;
      emit({ userId, count, capped: count >= PAGE && Boolean(res.page?.nextCursor) });
    }
  } catch {
    // A badge never shows an error; the next focus or tick tries again.
    fetchedAt = 0;
  } finally {
    if (inflight === controller) inflight = null;
  }
}

function watch(): () => void {
  const onFocus = () => void refresh();
  const onChanged = () => void refresh(true);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void refresh();
  };
  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void refresh();
  }, POLL_MS);
  window.addEventListener('focus', onFocus);
  window.addEventListener(NOTIFICATIONS_CHANGED, onChanged);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener('focus', onFocus);
    window.removeEventListener(NOTIFICATIONS_CHANGED, onChanged);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stopWatching) stopWatching = watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && stopWatching) {
      stopWatching();
      stopWatching = null;
    }
  };
}

function setUser(userId: string | null) {
  if (activeUser === userId) return;
  activeUser = userId;
  fetchedAt = 0;
  inflight?.abort();
  emit(userId ? { userId, count: 0, capped: false } : EMPTY);
  if (userId) void refresh(true);
}

const getSnapshot = () => state;
const getServerSnapshot = () => EMPTY;

export interface UnreadCount {
  /** 0 while signed out or not loaded. */
  count: number;
  /** True when the count is at least 20 and the API did not say the exact number. */
  capped: boolean;
  signedIn: boolean;
}

export function useUnreadCount(): UnreadCount {
  const { me, checking } = useSession();
  const userId = me?.id ?? null;
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!checking) setUser(userId);
  }, [userId, checking]);

  const mine = userId !== null && snap.userId === userId;
  return { count: mine ? snap.count : 0, capped: mine && snap.capped, signedIn: userId !== null };
}
