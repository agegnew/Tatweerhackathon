import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferComposerSkeleton, PostEditRoute } from '@/features/engage';

export const metadata: Metadata = { title: 'Post' };

export default function Page({ params }: { params: Promise<{ businessId: string; postId: string }> }) {
  return (
    <Suspense fallback={<OfferComposerSkeleton />}>
      <PostEditRoute params={params} />
    </Suspense>
  );
}
