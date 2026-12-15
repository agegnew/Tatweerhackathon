import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReviewsPage, ReviewsPageSkeleton } from '@/features/engage';

export const metadata: Metadata = { title: 'Reviews' };

export default function Page() {
  return (
    <Suspense fallback={<ReviewsPageSkeleton />}>
      <ReviewsPage />
    </Suspense>
  );
}
