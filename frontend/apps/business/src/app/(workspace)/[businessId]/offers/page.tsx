import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OffersPage, OffersPageSkeleton } from '@/features/engage';

export const metadata: Metadata = { title: 'Offers & rewards' };

// Suspense: the page reads ?tab=rewards.
export default function Page() {
  return (
    <Suspense fallback={<OffersPageSkeleton />}>
      <OffersPage />
    </Suspense>
  );
}
