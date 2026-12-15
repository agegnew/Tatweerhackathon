import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RouteSkeleton } from '@/features/orders';
import { OrderRoute } from './order-route';

export const metadata: Metadata = { title: 'Order' };

// Next 16: params is a promise; the client route unwraps it with use().
export default function Page({ params }: { params: Promise<{ businessId: string; orderId: string }> }) {
  return (
    <Suspense fallback={<RouteSkeleton kind="detail" />}>
      <OrderRoute params={params} />
    </Suspense>
  );
}
