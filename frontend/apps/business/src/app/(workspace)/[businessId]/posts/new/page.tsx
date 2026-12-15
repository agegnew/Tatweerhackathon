import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferComposerSkeleton, PostComposerPage } from '@/features/engage';

export const metadata: Metadata = { title: 'New post' };

// Suspense: the composer reads ?kind=, ?offerId= ("Promote in Live Liwa") and ?copy= ("Post again").
export default function Page() {
  return (
    <Suspense fallback={<OfferComposerSkeleton />}>
      <PostComposerPage />
    </Suspense>
  );
}
