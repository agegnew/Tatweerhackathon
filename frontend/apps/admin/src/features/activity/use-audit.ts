'use client';

// Region audit reads. The API has no filters yet (G8), so per-entity history pages through the newest entries
// (up to 5 × 100) and filters on the client.
import type { AuditEvent } from '@liwa/api-client';
import { adminPath, api } from '@/core/api';
import { useRegion } from '@/core/region';
import { useList, useQuery } from '@/core/use-query';

type AuditPage = { data: AuditEvent[]; page?: { nextCursor: string | null } };

export function useAuditFeed(limit = 20) {
  const { regionId, can } = useRegion();
  return useList<AuditEvent>(
    can('region.audit.read') ? `audit:${regionId}:${limit}` : null,
    (cursor, signal) => api.get<AuditPage>(adminPath(regionId, 'audit'), { query: { limit, cursor }, signal }),
    { fresh: true },
  );
}

/** Entries matching `predicate`; `key` names the predicate (e.g. the entity id) so a new entity refetches. */
export function useAuditFor(key: string, predicate: (e: AuditEvent) => boolean, o: { maxPages?: number; limit?: number } = {}) {
  const { regionId, can } = useRegion();
  const maxPages = o.maxPages ?? 5;
  const limit = o.limit ?? 100;
  return useQuery<AuditEvent[]>(can('region.audit.read') ? `audit-for:${regionId}:${key}` : null, async (signal) => {
    const out: AuditEvent[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < maxPages; i++) {
      const res = await api.get<AuditPage>(adminPath(regionId, 'audit'), { query: { limit, cursor }, signal });
      out.push(...res.data.filter(predicate));
      if (!res.page?.nextCursor) break;
      cursor = res.page.nextCursor;
    }
    return out;
  });
}
