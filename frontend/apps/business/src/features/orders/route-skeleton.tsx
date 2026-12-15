'use client';

// Suspense fallback for the biz-sell routes while the URL params resolve (a neutral skeleton, never a state).
import { Skeleton, SkeletonRows } from '@liwa/ui';

export function RouteSkeleton({ kind }: { kind: 'list' | 'detail' | 'tiles' | 'panel' }) {
  if (kind === 'panel') return <Skeleton height={340} radius={24} />;
  if (kind === 'tiles') return <SkeletonRows count={4} height={132} />;
  if (kind === 'detail') return <SkeletonRows count={3} height={120} />;
  return <SkeletonRows count={5} height={88} />;
}
