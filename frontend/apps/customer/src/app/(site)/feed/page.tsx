import type { Metadata } from 'next';
import { Suspense } from 'react';
import { FeedPage } from '@/features/live';

export const metadata: Metadata = { title: "Live Liwa: news from Liwa's family businesses" };

// useSearchParams (?tab=following, ?post=…) needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <FeedPage />
    </Suspense>
  );
}
