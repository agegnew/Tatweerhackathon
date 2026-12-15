'use client';

// Passport, challenges and rewards data (cust-loyalty spec §3, checked against the local API on 2026-12-15).
// The backend decides stamps, progress and rewards. Nothing here awards, counts or redeems: the UI shows the server's
// answer and refetches it. There is no push channel, so screens refetch when the tab becomes visible again.
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { api, ApiError, type Page } from '@/core/api';
import type { LocalizedText } from '@/core/format';

// ---------- Types (real response shapes) ----------

export type StampKind = 'PURCHASE' | 'VISIT' | 'EXPERIENCE';
export type KindLabelKey = 'IN_STORE' | 'ONLINE' | 'BOX' | 'VISIT' | 'EXPERIENCE' | 'PURCHASE';

export interface Stamp {
  id: string;
  businessId: string;
  programId?: string;
  /** PURCHASE | VISIT | EXPERIENCE. */
  kind: string;
  /** IN_STORE | ONLINE | BOX (purchases), VISIT, EXPERIENCE. */
  channel: string;
  /** ACTIVE | REVERSED. */
  status: string;
  awardedAt: string;
  /** MERCHANT_CONFIRMED | PROVIDER_VERIFIED | SIMULATED. */
  assurance: string;
  orderId?: string;
  reversalReason?: string;
}

export interface ChallengeProgress {
  challengeId: string;
  count: number;
  target: number;
  completed: boolean;
}

export interface Passport {
  id: string;
  programId: string;
  stamps: Stamp[];
  activeStampCount: number;
  historicalStampCount?: number;
  challengeProgress: ChallengeProgress[];
  nextCursor: string | null;
}

export interface ChallengeRules {
  eligibleStampKinds: string[];
  targetCount: number;
  allowedAssurance?: string[];
  allowHistoricalStamps?: boolean;
  repeatable?: boolean;
  ruleVersion?: number;
  eligibleBusinessIds?: string[];
  minimumNetMerchandiseMinor?: number;
  minimumDistinctBusinesses?: number;
}

export interface Challenge {
  id: string;
  programId: string;
  /** Present for a merchant challenge (the sponsor). */
  businessId?: string;
  title: LocalizedText;
  rules: ChallengeRules;
  startsAt: string;
  endsAt: string;
  /** DRAFT | PUBLISHED | PAUSED | ENDED. */
  status: string;
  /** Absent: no funded reward. Shown verbatim. */
  rewardSummary?: string;
}

export interface RewardTerms {
  redeemingBusinessIds: string[];
  redemptionInstructions: string;
  eligibleVariantIds?: string[];
  discountMinor?: number;
  discountPercentBps?: number;
  minimumSpendMinor?: number;
}

export interface RewardDefinition {
  id: string;
  title: LocalizedText;
  /** DISCOUNT | PRODUCT | EXPERIENCE. */
  kind: string;
  terms: RewardTerms;
  quantityCap?: number;
  validUntil?: string;
  /** The offer's state (ACTIVE | PAUSED | ENDED); the customer's grant is still honoured. */
  status?: string;
  challengeId?: string;
}

export type GrantStatus = 'AVAILABLE' | 'RESERVED' | 'REDEEMED' | 'EXPIRED' | 'REVOKED';

export interface RewardGrant {
  id: string;
  definition: RewardDefinition;
  status: GrantStatus | string;
  expiresAt: string;
  version: number;
}

export interface Redemption {
  id: string;
  rewardGrantId: string;
  businessId: string;
  /** RESERVED | CONFIRMED | RELEASED | EXPIRED. */
  status: string;
  expiresAt: string;
  /** Only in the reserve answer (and its replay). Never stored, logged or shown as text. */
  redemptionToken?: string;
}

export interface VisitProof {
  token: string;
  expiresAt: string;
  purpose: 'VISIT' | 'EXPERIENCE';
}

export interface Checkin {
  id: string;
  branchId: string;
  /** PENDING_CONFIRMATION | CONFIRMED | REJECTED. */
  status: string;
  localDate?: string;
  stampId?: string;
  businessId?: string;
}

export interface OrderSummary {
  id: string;
  businessId: string;
  channel: string;
  status: string;
  stampStatus?: string;
  createdAt?: string;
}

// ---------- Labels (keys into the copy dictionaries) ----------

const CHANNEL_KEYS: readonly KindLabelKey[] = ['IN_STORE', 'ONLINE', 'BOX', 'VISIT', 'EXPERIENCE'];

/** Visit, activity and the purchase channels are distinct (FE-019, FE-024): a visit is never labelled a purchase. */
export function stampKindKey(stamp: Pick<Stamp, 'kind' | 'channel'>): KindLabelKey {
  if ((CHANNEL_KEYS as readonly string[]).includes(stamp.channel)) return stamp.channel as KindLabelKey;
  if (stamp.kind === 'VISIT' || stamp.kind === 'EXPERIENCE') return stamp.kind;
  return 'PURCHASE';
}

/** PURCHASE | VISIT | EXPERIENCE for the filter chips (online and Box purchases are purchases, BR-025). */
export function stampFilterKind(stamp: Pick<Stamp, 'kind' | 'channel'>): StampKind {
  if (stamp.kind === 'VISIT' || stamp.channel === 'VISIT') return 'VISIT';
  if (stamp.kind === 'EXPERIENCE' || stamp.channel === 'EXPERIENCE') return 'EXPERIENCE';
  return 'PURCHASE';
}

export type AssuranceKey = 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED' | 'OTHER';

export function assuranceKey(assurance: string): AssuranceKey {
  return assurance === 'MERCHANT_CONFIRMED' || assurance === 'PROVIDER_VERIFIED' || assurance === 'SIMULATED' ? assurance : 'OTHER';
}

export const PENDING_STAMP_STATUSES = ['PENDING_PAYMENT', 'PENDING_FULFILLMENT', 'PENDING_SYNC'] as const;
export type PendingStampStatus = (typeof PENDING_STAMP_STATUSES)[number];

export function isPendingStamp(status: string | undefined): status is PendingStampStatus {
  return (PENDING_STAMP_STATUSES as readonly string[]).includes(status ?? '');
}

/** Order channel → the stamp label it will get. */
export function orderKindKey(channel: string): KindLabelKey {
  return channel === 'ONLINE' || channel === 'BOX' ? channel : 'IN_STORE';
}

/** ACTIVE stamps, newest first. */
export function activeStamps(stamps: readonly Stamp[]): Stamp[] {
  return stamps.filter((s) => s.status === 'ACTIVE').sort((a, b) => b.awardedAt.localeCompare(a.awardedAt));
}

/** One card per shop: its newest stamp stands for the rest (shown as ×N). */
export interface StampGroup {
  stamp: Stamp;
  ids: string[];
  count: number;
}

/** Groups stamps by shop, newest shop first (by each shop's newest stamp). */
export function groupByShop(stamps: readonly Stamp[]): StampGroup[] {
  const groups = new Map<string, StampGroup>();
  for (const s of [...stamps].sort((a, b) => b.awardedAt.localeCompare(a.awardedAt))) {
    const g = groups.get(s.businessId);
    if (g) {
      g.ids.push(s.id);
      g.count += 1;
    } else groups.set(s.businessId, { stamp: s, ids: [s.id], count: 1 });
  }
  return [...groups.values()];
}

export function isUsableGrant(g: Pick<RewardGrant, 'status'>): boolean {
  return g.status === 'AVAILABLE' || g.status === 'RESERVED';
}

/** The grant a completed challenge produced, if the server issued one: a usable one first (a challenge can fund several). */
export function grantForChallenge(grants: readonly RewardGrant[] | undefined, challengeId: string): RewardGrant | undefined {
  const mine = grants?.filter((g) => g.definition.challengeId === challengeId) ?? [];
  return mine.find(isUsableGrant) ?? mine[0];
}

/** Where "your reward is ready" leads: the one usable reward, or the rewards list when there are several. */
export function rewardHref(grants: readonly RewardGrant[] | undefined, challengeId: string): string | undefined {
  const usable = grants?.filter((g) => g.definition.challengeId === challengeId && isUsableGrant(g)) ?? [];
  return usable.length === 1 ? `/rewards/${usable[0].id}` : usable.length > 1 ? '/rewards' : undefined;
}

/** Ended for the visitor: the server says ENDED, or the end date has passed (needs a client clock, null on the server). */
export function isChallengeEnded(c: Pick<Challenge, 'status' | 'endsAt'>, now: number | null): boolean {
  if (c.status === 'ENDED') return true;
  return now !== null && Date.parse(c.endsAt) < now;
}

export function hasStarted(c: Pick<Challenge, 'startsAt'>, now: number | null): boolean {
  return now === null || Date.parse(c.startsAt) <= now;
}

/** The backend's wording for a capped-out reward (display hint only). */
export function isSoldOut(summary: string | undefined): boolean {
  return Boolean(summary && /have been issued/i.test(summary));
}

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

export function isNotOpened(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'PASSPORT_NOT_INITIALIZED';
}

export function isSignedOutError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

/** A route the running API does not have yet (planned additions): Nest answers "Cannot GET …". */
export function isMissingRoute(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 405 || (err.status === 404 && /^Cannot (GET|POST)/.test(err.message)));
}

// ---------- Small browser helpers ----------

/** Runs `fn` when the tab becomes visible again (the cheap substitute for the missing realtime socket). */
export function useOnVisible(fn: () => void, enabled = true): void {
  const run = useEffectEvent(fn);
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [enabled]);
}

/** Keeps the screen on while a code is shown (staff need time to scan). Failures are ignored. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let cancelled = false;
    let lock: WakeLockSentinel | null = null;
    const request = () => {
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) void l.release().catch(() => undefined);
          else lock = l;
        })
        .catch(() => undefined);
    };
    request();
    // The browser releases the lock when the tab is hidden; take it again on return.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !cancelled) request();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}

export function sessionRead<T>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function sessionWrite(key: string, value: unknown): void {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: recovering a code after a reload is not possible, everything else works.
  }
}

// ---------- Passport ----------

export const passportPath = (programId: string, limit: number, cursor?: string | null) =>
  `/me/passport?programId=${encodeURIComponent(programId)}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;

interface PassportState {
  passport?: Passport;
  /** Stamps from "Show older stamps" pages, appended after the first page. */
  older: Stamp[];
  cursor: string | null;
  error?: unknown;
  loading: boolean;
  loadingMore: boolean;
  /** When the data last arrived (ms), for the offline note. */
  loadedAt?: number;
}

export interface PassportData {
  passport: Passport | undefined;
  /** Every loaded stamp (first page plus older pages), deduplicated, newest first. */
  stamps: Stamp[];
  error: unknown;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  loadedAt: number | undefined;
  /** Refetch the first page, keeping what is on screen until the answer arrives. */
  reload: () => void;
  loadMore: () => void;
}

/** GET /me/passport (limit 100, newest first) with "Show older stamps" paging. `programId` null skips the call. */
export function usePassport(programId: string | null | undefined, enabled: boolean): PassportData {
  const [state, setState] = useState<PassportState>({ older: [], cursor: null, loading: false, loadingMore: false });
  const [nonce, setNonce] = useState(0);
  const active = Boolean(programId) && enabled;

  useEffect(() => {
    if (!active || !programId) return;
    const controller = new AbortController();
    api
      .get<{ data: Passport }>(passportPath(programId, 100), { signal: controller.signal })
      .then((res) =>
        setState((s) => {
          const firstIds = new Set(res.data.stamps.map((x) => x.id));
          const older = s.older.filter((x) => !firstIds.has(x.id));
          return {
            passport: res.data,
            older,
            cursor: older.length ? s.cursor : res.data.nextCursor,
            loading: false,
            loadingMore: false,
            loadedAt: Date.now(),
          };
        }),
      )
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        setState((s) => ({ ...s, error, loading: false }));
      });
    return () => controller.abort();
  }, [active, programId, nonce]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: undefined }));
    setNonce((n) => n + 1);
  }, []);

  const busy = useRef(false);
  const loadMore = useCallback(() => {
    const cursor = state.cursor;
    if (!programId || !cursor || busy.current) return;
    busy.current = true;
    setState((s) => ({ ...s, loadingMore: true }));
    api
      .get<{ data: Passport }>(passportPath(programId, 100, cursor))
      .then((res) =>
        setState((s) => {
          const seen = new Set([...(s.passport?.stamps ?? []), ...s.older].map((x) => x.id));
          return { ...s, older: [...s.older, ...res.data.stamps.filter((x) => !seen.has(x.id))], cursor: res.data.nextCursor, loadingMore: false };
        }),
      )
      .catch((error: unknown) => {
        // A stale cursor: start again from the first page.
        if (error instanceof ApiError && error.code === 'INVALID_CURSOR') {
          setState((s) => ({ ...s, older: [], cursor: null, loadingMore: false }));
          setNonce((n) => n + 1);
        } else setState((s) => ({ ...s, loadingMore: false, error }));
      })
      .finally(() => {
        busy.current = false;
      });
  }, [programId, state.cursor]);

  const stamps = useMemo(() => {
    const all = [...(state.passport?.stamps ?? []), ...state.older];
    const seen = new Set<string>();
    return all.filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((a, b) => b.awardedAt.localeCompare(a.awardedAt));
  }, [state.passport, state.older]);

  return {
    passport: state.passport,
    stamps,
    error: state.error,
    loading: active && (state.loading || (!state.passport && !state.error)),
    loadingMore: state.loadingMore,
    hasMore: Boolean(state.cursor),
    loadedAt: state.loadedAt,
    reload,
    loadMore,
  };
}

// ---------- Generic list with "Show more" ----------

interface ListState<T> {
  items: T[];
  cursor: string | null;
  /** Pages loaded so far (1 after the first answer). */
  pages: number;
  error?: unknown;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
}

export interface ListData<T> {
  items: T[] | undefined;
  error: unknown;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  reload: () => void;
  loadMore: () => void;
}

/** A paged `{ data, page: { nextCursor } }` list. `path` null skips the call; reload keeps the list on screen. */
export function usePagedList<T extends { id: string }>(path: string | null): ListData<T> {
  const [state, setState] = useState<ListState<T>>({ items: [], cursor: null, pages: 0, loading: false, loadingMore: false, loaded: false });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api
      .get<Page<T>>(path, { signal: controller.signal })
      .then((res) =>
        setState((s) => {
          // Keep later pages the visitor already opened (older items), minus anything now on page one.
          const firstIds = new Set(res.data.map((x) => x.id));
          const keepRest = s.loaded && s.pages > 1 ? s.items.filter((x) => !firstIds.has(x.id)) : [];
          return {
            items: [...res.data, ...keepRest],
            cursor: keepRest.length ? s.cursor : (res.page?.nextCursor ?? null),
            pages: keepRest.length ? s.pages : 1,
            loading: false,
            loadingMore: false,
            loaded: true,
          };
        }),
      )
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'AbortError') return;
        setState((s) => ({ ...s, error, loading: false }));
      });
    return () => controller.abort();
  }, [path, nonce]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: undefined }));
    setNonce((n) => n + 1);
  }, []);

  const busy = useRef(false);
  const loadMore = useCallback(() => {
    const cursor = state.cursor;
    if (!path || !cursor || busy.current) return;
    busy.current = true;
    setState((s) => ({ ...s, loadingMore: true }));
    api
      .get<Page<T>>(`${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`)
      .then((res) =>
        setState((s) => {
          const seen = new Set(s.items.map((x) => x.id));
          return {
            ...s,
            items: [...s.items, ...res.data.filter((x) => !seen.has(x.id))],
            cursor: res.page?.nextCursor ?? null,
            pages: s.pages + 1,
            loadingMore: false,
          };
        }),
      )
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.code === 'INVALID_CURSOR') {
          setState((s) => ({ ...s, items: [], loaded: false, cursor: null, pages: 0, loadingMore: false }));
          setNonce((n) => n + 1);
        } else setState((s) => ({ ...s, loadingMore: false, error }));
      })
      .finally(() => {
        busy.current = false;
      });
  }, [path, state.cursor]);

  return {
    items: state.loaded ? state.items : undefined,
    error: state.error,
    loading: path !== null && (state.loading || (!state.loaded && !state.error)),
    loadingMore: state.loadingMore,
    hasMore: Boolean(state.cursor),
    reload,
    loadMore,
  };
}

/** The visitor's rewards (newest first, history included). */
export function useRewards(enabled: boolean): ListData<RewardGrant> {
  return usePagedList<RewardGrant>(enabled ? '/me/rewards?limit=50' : null);
}

// ---------- Challenges ----------

export interface ChallengesData {
  /** Live (published, not ended) challenges of the region. */
  live: Challenge[] | undefined;
  /** Every challenge known so far by id: live ones plus ended/superseded versions fetched for progress entries. */
  byId: Map<string, Challenge>;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/**
 * GET /challenges?regionId (live versions), plus GET /challenges/{id} for each progress id missing from the live list
 * (ended or superseded versions still have a title and terms).
 */
export function useChallenges(regionId: string | null | undefined, progressIds: readonly string[]): ChallengesData {
  const live = usePagedList<Challenge>(regionId ? `/challenges?regionId=${encodeURIComponent(regionId)}&limit=50` : null);
  const [extra, setExtra] = useState<Map<string, Challenge>>(() => new Map());
  const liveIds = useMemo(() => new Set((live.items ?? []).map((c) => c.id)), [live.items]);
  const missingKey = useMemo(
    () => (live.items ? [...new Set(progressIds)].filter((id) => !liveIds.has(id)).sort().join(',') : ''),
    [live.items, liveIds, progressIds],
  );

  useEffect(() => {
    if (!missingKey) return;
    const controller = new AbortController();
    Promise.all(
      missingKey.split(',').map((id) =>
        api
          .get<{ data: Challenge }>(`/challenges/${encodeURIComponent(id)}`, { signal: controller.signal })
          .then((res) => res.data)
          .catch(() => null),
      ),
    ).then((found) => {
      if (controller.signal.aborted) return;
      setExtra((prev) => {
        const next = new Map(prev);
        for (const c of found) if (c) next.set(c.id, c);
        return next;
      });
    });
    return () => controller.abort();
  }, [missingKey]);

  const byId = useMemo(() => {
    const map = new Map(extra);
    for (const c of live.items ?? []) map.set(c.id, c);
    return map;
  }, [extra, live.items]);

  return { live: live.items, byId, error: live.error, loading: live.loading, reload: live.reload };
}

// ---------- Business names for ids outside the map ----------

export interface ShopSummary {
  id: string;
  slug?: string;
  name: LocalizedText;
}

/** GET /businesses/{id} for ids the map does not list (a business can leave the map but keep its stamps). */
export function useBusinessFallback(ids: readonly string[], known: ReadonlySet<string> | null): Map<string, ShopSummary> {
  const [found, setFound] = useState<Map<string, ShopSummary>>(() => new Map());
  const key = useMemo(() => (known ? [...new Set(ids)].filter((id) => !known.has(id)).sort().join(',') : ''), [ids, known]);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.all(
      key.split(',').map((id) =>
        api
          .get<{ data: ShopSummary }>(`/businesses/${encodeURIComponent(id)}`, { signal: controller.signal })
          .then((res) => res.data)
          .catch(() => null),
      ),
    ).then((list) => {
      if (controller.signal.aborted) return;
      setFound((prev) => {
        const next = new Map(prev);
        for (const b of list) if (b) next.set(b.id, b);
        return next;
      });
    });
    return () => controller.abort();
  }, [key]);

  return found;
}
