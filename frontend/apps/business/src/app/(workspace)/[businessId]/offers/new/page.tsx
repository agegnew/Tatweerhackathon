import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferComposerPage, OfferComposerSkeleton } from '@/features/engage';

export const metadata: Metadata = { title: 'New offer' };

// Suspense: the composer reads ?copy=<offerId> ("Copy as new offer").
export default function Page() {
  return (
    <Suspense fallback={<OfferComposerSkeleton />}>
      <OfferComposerPage />
    </Suspense>
  );
}
