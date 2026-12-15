import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RouteSkeleton } from '@/features/orders';
import { CounterPage } from '@/features/counter';

export const metadata: Metadata = { title: 'Counter' };

export default function Page() {
  return (
    <Suspense fallback={<RouteSkeleton kind="panel" />}>
      <CounterPage />
    </Suspense>
  );
}
