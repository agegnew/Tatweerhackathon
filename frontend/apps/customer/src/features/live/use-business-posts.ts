'use client';

// The live posts of one business, for the store's "Latest from {shop}". Asks the feed with the planned `businessId`
// filter (backend A3) first; while the API does not know it yet (400 VALIDATION_ERROR), it reads the region feed and
// filters here. Either way the result is filtered by business again, so a server that ignores the filter is harmless.
import { useMemo } from 'react';
import { ApiError, type Page } from '@/core/api';
import { useApi } from '@/core/use-api';
import type { Post } from './types';

export function useBusinessPosts(businessId: string, regionId: string | undefined) {
  const direct = useApi<Page<Post>>(regionId ? `/feed?regionId=${regionId}&businessId=${businessId}&limit=10` : null);
  const unsupported = direct.error instanceof ApiError && direct.error.status === 400;
  const regional = useApi<Page<Post>>(regionId && unsupported ? `/feed?regionId=${regionId}&limit=50` : null);
  const source = unsupported ? regional : direct;
  const posts = useMemo(() => (source.data?.data ?? []).filter((p) => p.businessId === businessId), [source.data, businessId]);
  return { posts, loading: source.loading, error: source.error };
}
