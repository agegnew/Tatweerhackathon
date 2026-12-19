import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SeasonsPage, SeasonsPageSkeleton } from '@/features/seasons';

export const metadata: Metadata = { title: 'Book ahead' };

export default function Page() {
  return (
    <Suspense fallback={<SeasonsPageSkeleton />}>
      <SeasonsPage />
    </Suspense>
  );
}
