import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferComposerSkeleton, RewardEditRoute } from '@/features/engage';

export const metadata: Metadata = { title: 'Passport reward' };

export default function Page({ params }: { params: Promise<{ businessId: string; rewardId: string }> }) {
  return (
    <Suspense fallback={<OfferComposerSkeleton />}>
      <RewardEditRoute params={params} />
    </Suspense>
  );
}
