import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferComposerSkeleton, RewardComposerPage } from '@/features/engage';

export const metadata: Metadata = { title: 'New passport reward' };

export default function Page() {
  return (
    <Suspense fallback={<OfferComposerSkeleton />}>
      <RewardComposerPage />
    </Suspense>
  );
}
