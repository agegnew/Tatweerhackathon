import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RouteSkeleton } from '@/features/orders';
import { SaleRoute } from './sale-route';

export const metadata: Metadata = { title: 'Sale' };

// Next 16: params is a promise; the client route unwraps it with use().
export default function Page({ params }: { params: Promise<{ businessId: string; checkoutId: string }> }) {
  return (
    <Suspense fallback={<RouteSkeleton kind="panel" />}>
      <SaleRoute params={params} />
    </Suspense>
  );
}
