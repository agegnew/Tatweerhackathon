import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OrdersPage, RouteSkeleton } from '@/features/orders';

export const metadata: Metadata = { title: 'Orders' };

export default function Page() {
  return (
    <Suspense fallback={<RouteSkeleton kind="list" />}>
      <OrdersPage />
    </Suspense>
  );
}
