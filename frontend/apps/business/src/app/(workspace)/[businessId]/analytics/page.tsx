import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReportsPage } from '@/features/analytics';

export const metadata: Metadata = { title: 'Reports' };

// ReportsPage keeps the period in the URL (useSearchParams), so it sits inside its own Suspense boundary.
export default function Page() {
  return (
    <Suspense>
      <ReportsPage />
    </Suspense>
  );
}
