import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferComposerSkeleton, OfferEditRoute } from '@/features/engage';

export const metadata: Metadata = { title: 'Offer' };

export default function Page({ params }: { params: Promise<{ businessId: string; offerId: string }> }) {
  return (
    <Suspense fallback={<OfferComposerSkeleton />}>
      <OfferEditRoute params={params} />
    </Suspense>
  );
}
