'use client';

// The signed-in visitor's marketing choices (GET/PUT /v1/me/consents), shared by every NewsSwitches on screen.
// One module cache keyed by the user id: it loads once per account (following the cursor), switches flip at once and
// settle to the server's answer, and a different account (or signing out) drops the cache. A missing row means off.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api, type Page } from '@/core/api';
import { useSession } from '@/core/session';
import { COMMS_POLICY_VERSION } from './copy';
import type { Channel, Consent, LoadStatus, Purpose, Sender } from './types';

interface State {
  userId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: unknown;
  /** `PURPOSE:senderId:CHANNEL` → granted. */
  granted: ReadonlyMap<string, boolean>;
  /** Businesses with any merchant-news row (granted or withdrawn), newest choice first. */
  businessIds: readonly string[];
  /** Keys with a PUT in flight. */
  pending: ReadonlySet<string>;
}

const EMPTY: State = { userId: null, status: 'idle', granted: new Map(), businessIds: [], pending: new Set() };
let state: State = EMPTY;
let loading: Promise<void> | null = null;
let loadedAt = 0;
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

export function purposeOf(sender: Sender): Purpose {
  return sender.kind === 'BUSINESS' ? 'MERCHANT_MARKETING' : 'REGION_MARKETING';
}

export function consentKey(sender: Sender, channel: Channel | string): string {
  return `${purposeOf(sender)}:${sender.kind === 'BUSINESS' ? sender.businessId : sender.regionId}:${channel}`;
}

function rowKey(c: Consent): string | null {
  const id = c.purpose === 'MERCHANT_MARKETING' ? c.businessId : c.regionId;
  return id ? `${c.purpose}:${id}:${c.channel}` : null;
}

async function load(userId: string): Promise<void> {
  emit({ ...EMPTY, userId, status: 'loading' });
  try {
    const rows: Consent[] = [];
    let cursor: string | null = null;
    // Newest first; one row per (sender, channel, purpose). A guard keeps a broken cursor from looping.
    for (let i = 0; i < 20; i++) {
      const q: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const res: Page<Consent> = await api.get<Page<Consent>>(`/me/consents?limit=100${q}`);
      rows.push(...res.data);
      cursor = res.page?.nextCursor ?? null;
      if (!cursor) break;
    }
    if (state.userId !== userId) return;
    const granted = new Map<string, boolean>();
    const businessIds: string[] = [];
    for (const row of rows) {
      const key = rowKey(row);
      if (key && !granted.has(key)) granted.set(key, row.granted);
      if (row.purpose === 'MERCHANT_MARKETING' && row.businessId && !businessIds.includes(row.businessId)) businessIds.push(row.businessId);
    }
    loadedAt = Date.now();
    emit({ ...state, status: 'ready', granted, businessIds, error: undefined });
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

/**
 * Saves one choice: the switch flips at once, then shows what the server stored. Throws the API error after putting
 * the switch back, so the caller can say why.
 */
async function setConsent(sender: Sender, channel: Channel, granted: boolean, source: string): Promise<boolean> {
  const key = consentKey(sender, channel);
  const before = state.granted.get(key);
  const optimistic = new Map(state.granted).set(key, granted);
  emit({ ...state, granted: optimistic, pending: new Set(state.pending).add(key) });
  const target = sender.kind === 'BUSINESS' ? { businessId: sender.businessId } : { regionId: sender.regionId };
  try {
    const res = await api.put<{ data: Consent }>('/me/consents', {
      ...target,
      channel,
      purpose: purposeOf(sender),
      granted,
      policyVersion: COMMS_POLICY_VERSION,
      source,
    });
    const next = new Map(state.granted).set(key, res.data.granted);
    const pending = new Set(state.pending);
    pending.delete(key);
    const businessIds =
      sender.kind === 'BUSINESS' && !state.businessIds.includes(sender.businessId) ? [sender.businessId, ...state.businessIds] : state.businessIds;
    emit({ ...state, granted: next, pending, businessIds });
    return res.data.granted;
  } catch (err) {
    const next = new Map(state.granted);
    if (before === undefined) next.delete(key);
    else next.set(key, before);
    const pending = new Set(state.pending);
    pending.delete(key);
    emit({ ...state, granted: next, pending });
    throw err;
  }
}

export interface ConsentsApi {
  status: LoadStatus;
  error: unknown;
  /** The stored choice; false when there is none (every opt-in starts off). */
  isGranted: (sender: Sender, channel: Channel) => boolean;
  isPending: (sender: Sender, channel: Channel) => boolean;
  /** Channels with a granted choice for this sender. */
  grantedChannels: (sender: Sender, channels: readonly Channel[]) => Channel[];
  businessIds: readonly string[];
  set: (sender: Sender, channel: Channel, granted: boolean, source: string) => Promise<boolean>;
  reload: () => void;
  /** Read again if the cached choices are older than `maxAgeMs` (another tab or device may have changed them). */
  refreshIfOlder: (maxAgeMs: number) => void;
}

export function useConsents(): ConsentsApi {
  const { me, checking } = useSession();
  const userId = me?.id ?? null;
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (!checking) ensure(userId);
  }, [userId, checking]);

  const reload = useCallback(() => ensure(userId, true), [userId]);
  const refreshIfOlder = useCallback(
    (maxAgeMs: number) => {
      if (userId && state.userId === userId && state.status === 'ready' && Date.now() - loadedAt > maxAgeMs) ensure(userId, true);
    },
    [userId],
  );
  const mine = snap.userId === userId;
  const status: LoadStatus =
    checking ? 'loading' : !userId ? 'signed-out' : !mine || snap.status === 'idle' || snap.status === 'loading' ? 'loading' : snap.status;
  const granted = mine ? snap.granted : EMPTY.granted;
  const pending = mine ? snap.pending : EMPTY.pending;

  return {
    status,
    error: mine ? snap.error : undefined,
    isGranted: (sender, channel) => granted.get(consentKey(sender, channel)) === true,
    isPending: (sender, channel) => pending.has(consentKey(sender, channel)),
    grantedChannels: (sender, channels) => channels.filter((c) => granted.get(consentKey(sender, c)) === true),
    businessIds: mine ? snap.businessIds : EMPTY.businessIds,
    set: setConsent,
    reload,
    refreshIfOlder,
  };
}
