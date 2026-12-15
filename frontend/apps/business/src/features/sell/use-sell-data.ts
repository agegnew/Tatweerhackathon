'use client';

// Reads for the Sell composer (biz-sell §3.1): the whole catalog (paged), stock for the chosen branch (paged; a
// missing row means 0 available) and the offers running now. Catalog `availableQuantity` is a total over all
// branches, so Sell never uses it.
import { useMemo } from 'react';
import type { Inventory, Offer, Product } from '@liwa/api-client';
import { api } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { useQuery } from '@/core/query';
import { tilesFrom, type Tile } from './sell-model';

interface Paged<T> {
  data: T[];
  page?: { nextCursor: string | null };
}

async function allPages<T>(path: string, query: Record<string, string | number | undefined>, signal: AbortSignal): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const res = await api.get<Paged<T>>(path, { signal, query: { ...query, limit: 100, cursor } });
    out.push(...res.data);
    cursor = res.page?.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return out;
}

export interface SellData {
  tiles: Tile[] | undefined;
  catalogError: unknown;
  catalogLoading: boolean;
  reloadCatalog: () => void;
  /** variantId → available at the branch; undefined while unknown (then no stock limit is shown). */
  stock: Map<string, number> | undefined;
  stockError: unknown;
  reloadStock: () => void;
  offers: Offer[];
}

export function useSellData(branchId: string | null): SellData {
  const { businessId } = useBusiness();

  const catalog = useBusinessQuery<Product[]>(['sell-catalog'], (signal) => allPages<Product>(`/businesses/${businessId}/catalog`, {}, signal), {
    refetchOnFocus: true,
  });

  const inventory = useBusinessQuery<Inventory[]>(
    branchId ? ['sell-stock', branchId] : null,
    (signal) => allPages<Inventory>(`/businesses/${businessId}/inventory`, { branchId: branchId ?? undefined }, signal),
    { refetchOnFocus: true },
  );

  // Public list (published and running); a failure just hides the offer row.
  const offers = useQuery<Offer[]>(`${businessId}|sell-offers`, async (signal) => {
    const res = await api.get<Paged<Offer>>(`/businesses/${businessId}/offers`, { signal, quiet: true });
    const now = Date.now();
    return res.data.filter((o) => o.status === 'PUBLISHED' && Date.parse(o.startsAt) <= now && now < Date.parse(o.endsAt));
  });

  const tiles = useMemo(() => (catalog.data ? tilesFrom(catalog.data) : undefined), [catalog.data]);
  const stock = useMemo(() => {
    if (!inventory.data) return undefined;
    const m = new Map<string, number>();
    for (const row of inventory.data) if (row.branchId === branchId) m.set(row.variantId, Math.max(0, row.available));
    return m;
  }, [inventory.data, branchId]);

  const running = useMemo(() => offers.data ?? [], [offers.data]);

  return {
    tiles,
    catalogError: catalog.error,
    catalogLoading: catalog.loading,
    reloadCatalog: catalog.reload,
    stock,
    stockError: inventory.error,
    reloadStock: inventory.reload,
    offers: running,
  };
}
