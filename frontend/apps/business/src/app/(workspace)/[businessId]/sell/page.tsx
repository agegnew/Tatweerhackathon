import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RouteSkeleton } from '@/features/orders';
import { SellPage } from '@/features/sell';

export const metadata: Metadata = { title: 'Sell' };

export default function Page() {
  return (
    <Suspense fallback={<RouteSkeleton kind="tiles" />}>
      <SellPage />
    </Suspense>
  );
}
