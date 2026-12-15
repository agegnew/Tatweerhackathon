import type { Metadata } from 'next';
import { Suspense } from 'react';
import { NewsletterComposerPage, OfferComposerSkeleton } from '@/features/engage';

export const metadata: Metadata = { title: 'New message' };

// Suspense: the composer reads ?draft=<id> ("Review & send") and ?copy=<id>.
export default function Page() {
  return (
    <Suspense fallback={<OfferComposerSkeleton />}>
      <NewsletterComposerPage />
    </Suspense>
  );
}
