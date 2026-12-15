import type { Metadata } from 'next';
import { Suspense } from 'react';
import { NewsletterPage, NewsletterPageSkeleton } from '@/features/engage';

export const metadata: Metadata = { title: 'Newsletter' };

export default function Page() {
  return (
    <Suspense fallback={<NewsletterPageSkeleton />}>
      <NewsletterPage />
    </Suspense>
  );
}
