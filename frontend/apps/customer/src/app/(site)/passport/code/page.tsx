import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VisitCodePage } from '@/features/passport';

export const metadata: Metadata = { title: 'Your visit code', referrer: 'no-referrer' };

export default function Page() {
  // useSearchParams (?purpose=) needs a Suspense boundary.
  return (
    <Suspense>
      <VisitCodePage />
    </Suspense>
  );
}
