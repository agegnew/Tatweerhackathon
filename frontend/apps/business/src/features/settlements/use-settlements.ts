'use client';

// Statements (biz-money §2.3, §3.3): pages of 100, newest first, "Load more" follows nextCursor. Each statement's
// order (reference, completion date, hold reason) is looked up with orders.read, 6 at a time, cached by order id.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { fetchOrder, fetchSettlementsPage, mapLimit, type MerchantOrder, type Settlement } from '@/features/money';

export interface SettlementsData {
  items: Settlement[];
  nextCursor: string | null;
}

export function useSettlements() {
  const { businessId, can } = useBusiness();
  const query = useBusinessQuery<SettlementsData>(can('finance.read') ? ['settlements'] : null, (signal) => fetchSettlementsPage(businessId, null, signal));
  const [moreLoading, setMoreLoading] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const { data, setData } = query;

  const loadMore = useCallback(async () => {
    const cursor = data?.nextCursor;
    if (!cursor) return;
    setMoreLoading(true);
    setMoreError(null);
    try {
      const next = await fetchSettlementsPage(businessId, cursor);
      setData((prev) => {
        const seen = new Set((prev?.items ?? []).map((x) => x.id));
        return { items: [...(prev?.items ?? []), ...next.items.filter((x) => !seen.has(x.id))], nextCursor: next.nextCursor };
      });
    } catch (err) {
      setMoreError(err);
    } finally {
      setMoreLoading(false);
    }
  }, [businessId, data?.nextCursor, setData]);

  return { ...query, loadMore, moreLoading, moreError };
}

/** Missing from the map = still loading. */
export type OrderLookup = { state: 'ok'; order: MerchantOrder } | { state: 'error' };

/** Orders behind the statements, fetched once each (6 at a time). Empty when the member can't read orders. */
export function useOrderLookups(orderIds: readonly string[], enabled: boolean): Record<string, OrderLookup> {
  const [lookups, setLookups] = useState<Record<string, OrderLookup>>({});
  const requested = useRef(new Set<string>());
  const key = orderIds.join(',');

  useEffect(() => {
    if (!enabled) return;
    const asked = requested.current;
    const missing = [...new Set(key ? key.split(',') : [])].filter((id) => !asked.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => asked.add(id));
    const controller = new AbortController();
    const done = new Set<string>();
    void mapLimit(
      missing,
      6,
      async (id) => {
        let next: OrderLookup;
        try {
          next = { state: 'ok', order: await fetchOrder(id, controller.signal) };
        } catch (err) {
          if (controller.signal.aborted) throw err;
          next = { state: 'error' };
        }
        done.add(id);
        setLookups((prev) => ({ ...prev, [id]: next }));
      },
      controller.signal,
    ).catch(() => undefined);
    return () => {
      controller.abort();
      // Lookups cut short are asked again by the next run.
      missing.forEach((id) => {
        if (!done.has(id)) asked.delete(id);
      });
    };
  }, [key, enabled]);

  return lookups;
}
