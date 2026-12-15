'use client';

// The review inbox: the first page through useBusinessQuery (refetched on focus), "Show more" pages appended, and a
// local patch after a reply (the card is replaced from the reply response; no refetch, the public list is cached).
// Appended pages and patches are tagged with the first page they belong to, so a fresh read starts over cleanly.
import { useCallback, useMemo, useState } from 'react';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { fetchReviews, type EngageReview, type ReviewsPage } from '../shared/api';

export interface ReviewsState {
  items: EngageReview[] | undefined;
  source: ReviewsPage['source'] | undefined;
  /** Every review waiting for a reply (managed list); undefined on the public fallback. */
  unansweredCount: number | undefined;
  nextCursor: string | null;
  loading: boolean;
  error: unknown;
  reload: () => void;
  loadMore: () => Promise<void>;
  loadingMore: boolean;
  moreError: unknown;
  replace: (review: EngageReview) => void;
  drop: (reviewId: string) => void;
}

interface Extra {
  base: ReviewsPage;
  items: EngageReview[];
  nextCursor: string | null;
}

interface Patches {
  base: ReviewsPage;
  map: Map<string, EngageReview | null>;
}

export function useReviews(enabled: boolean): ReviewsState {
  const { businessId } = useBusiness();
  const first = useBusinessQuery(enabled ? ['engage', 'reviews'] : null, (signal) => fetchReviews(businessId, { signal }), { refetchOnFocus: true });
  const firstData = first.data;
  const [extraState, setExtra] = useState<Extra | null>(null);
  const [patchState, setPatches] = useState<Patches | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);

  const extra = extraState && extraState.base === firstData ? extraState : null;
  const patches = patchState && patchState.base === firstData ? patchState.map : null;

  const items = useMemo(() => {
    if (!firstData) return undefined;
    const seen = new Set<string>();
    const out: EngageReview[] = [];
    for (const r of [...firstData.items, ...(extra?.items ?? [])]) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const patched = patches?.has(r.id) ? patches.get(r.id) : r;
      if (patched) out.push(patched);
    }
    return out;
  }, [firstData, extra, patches]);

  const nextCursor = extra ? extra.nextCursor : (firstData?.nextCursor ?? null);

  const loadMore = useCallback(async () => {
    if (!nextCursor || !firstData) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchReviews(businessId, { cursor: nextCursor });
      setExtra((prev) => ({
        base: firstData,
        items: [...(prev && prev.base === firstData ? prev.items : []), ...page.items],
        nextCursor: page.nextCursor,
      }));
    } catch (err) {
      setMoreError(err);
    } finally {
      setLoadingMore(false);
    }
  }, [businessId, nextCursor, firstData]);

  const patch = useCallback(
    (id: string, value: EngageReview | null) => {
      if (!firstData) return;
      setPatches((prev) => {
        const map = new Map(prev && prev.base === firstData ? prev.map : []);
        map.set(id, value);
        return { base: firstData, map };
      });
    },
    [firstData],
  );

  const replace = useCallback((review: EngageReview) => patch(review.id, review), [patch]);
  const drop = useCallback((reviewId: string) => patch(reviewId, null), [patch]);

  // The server count, adjusted for replies posted on this screen since it was read.
  const unansweredCount = useMemo(() => {
    if (firstData?.unansweredCount === undefined) return undefined;
    if (!patches) return firstData.unansweredCount;
    const before = new Map([...firstData.items, ...(extra?.items ?? [])].map((r) => [r.id, r]));
    let answered = 0;
    patches.forEach((after, id) => {
      const was = before.get(id);
      if (was && !was.reply && (after === null || after.reply)) answered++;
    });
    return Math.max(0, firstData.unansweredCount - answered);
  }, [firstData, extra, patches]);

  return {
    items,
    source: firstData?.source,
    unansweredCount,
    nextCursor,
    loading: first.loading,
    error: first.error,
    reload: first.reload,
    loadMore,
    loadingMore,
    moreError,
    replace,
    drop,
  };
}
