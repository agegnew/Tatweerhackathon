import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OfferFormPage, SeasonsPageSkeleton } from '@/features/seasons';

export const metadata: Metadata = { title: 'New season offer' };

export default function Page() {
  return (
    <Suspense fallback={<SeasonsPageSkeleton />}>
      <OfferFormPage />
    </Suspense>
  );
}
