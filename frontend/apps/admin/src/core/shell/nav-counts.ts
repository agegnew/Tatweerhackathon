'use client';

// Count badges for the nav (admin-ops §2.6): Verify = applications waiting; Moderation = reports + help requests.
// Read with limit=100; 100 or more shows "99+". Refreshed on mount, on focus and every 60 s while visible.
import { useEffect } from 'react';
import { api, adminPath } from '../api';
import { useRegion } from '../region';
import { useQuery } from '../use-query';

interface CountPage {
  data: unknown[];
  page?: { nextCursor: string | null };
}

async function countOf(path: string, signal: AbortSignal): Promise<number> {
  const res = await api.get<CountPage>(path, { query: { limit: 100 }, signal, quiet: true });
  return res.page?.nextCursor ? Math.max(res.data.length, 100) : res.data.length;
}

export interface NavCounts {
  verify?: number;
  moderation?: number;
}

export function useNavCounts(): NavCounts {
  const { regionId, can } = useRegion();
  const canVerify = can('region.businesses.verify');
  const canModerate = can('region.content.moderate');
  const canHelp = can('region.support.read');
  const key = `nav-counts:${regionId}:${canVerify}:${canModerate}:${canHelp}`;
  const { data, reload } = useQuery<NavCounts>(
    key,
    async (signal) => {
      const settle = (p: Promise<number>) => p.catch(() => undefined);
      const [verify, reports, help] = await Promise.all([
        canVerify ? settle(countOf(adminPath(regionId, 'verifications'), signal)) : undefined,
        canModerate ? settle(countOf(adminPath(regionId, 'moderation'), signal)) : undefined,
        canHelp ? settle(countOf(adminPath(regionId, 'support-cases'), signal)) : undefined,
      ]);
      const moderation = reports === undefined && help === undefined ? undefined : (reports ?? 0) + (help ?? 0);
      return { verify, moderation };
    },
    { fresh: true },
  );
  useEffect(() => {
    window.addEventListener(COUNTS_EVENT, reload);
    return () => window.removeEventListener(COUNTS_EVENT, reload);
  }, [reload]);
  return data ?? {};
}

const COUNTS_EVENT = 'liwa-admin:counts-changed';

/** Call after a decision that changes a queue, so the nav badges update at once. */
export function refreshNavCounts(): void {
  window.dispatchEvent(new Event(COUNTS_EVENT));
}

export function countText(n: number): string {
  return n >= 100 ? '99+' : String(n);
}
