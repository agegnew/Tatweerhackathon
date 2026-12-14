'use client';

// GET /v1/regions (public, cached 60 s by the API). Onboarding picks the region; locations always send the region's
// time zone (the merchant never types one).
import type { Region } from '@liwa/api-client';
import { api } from './api';
import { useQuery, type QueryState } from './query';

let cached: Region[] | null = null;

export function useRegions(): QueryState<Region[]> {
  return useQuery<Region[]>('regions', async (signal) => {
    if (cached) return cached;
    const res = await api.get<{ data: Region[] }>('/regions', { signal, query: { limit: 100 }, quiet: true });
    cached = res.data;
    return res.data;
  });
}

/** The region's IANA time zone; the pilot region is Asia/Dubai (UTC+4, no daylight saving). */
export function regionTimezone(regions: readonly Region[] | undefined, regionId: string): string {
  return regions?.find((r) => r.id === regionId)?.timezone ?? 'Asia/Dubai';
}
