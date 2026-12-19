import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferPage, SeasonsPageSkeleton } from '@/features/seasons';

export const metadata: Metadata = { title: 'Season offer' };

export default function Page({ params }: { params: Promise<{ businessId: string; offerId: string }> }) {
  return (
    <Suspense fallback={<SeasonsPageSkeleton />}>
      <OfferPage params={params} />
    </Suspense>
  );
}
