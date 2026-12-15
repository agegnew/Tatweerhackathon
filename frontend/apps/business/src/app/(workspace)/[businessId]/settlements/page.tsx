import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MoneyPage } from '@/features/settlements';

export const metadata: Metadata = { title: 'Money' };

// MoneyPage reads ?order= (useSearchParams), so it sits inside its own Suspense boundary.
export default function Page() {
  return (
    <Suspense>
      <MoneyPage />
    </Suspense>
  );
}
