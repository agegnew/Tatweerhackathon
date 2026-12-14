import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OrderPage } from '@/features/orders';

export const metadata: Metadata = { title: 'Your order on Liwa' };

export default function Page({ params }: PageProps<'/orders/[orderId]'>) {
  return (
    <Suspense fallback={null}>
      <OrderPage params={params} />
    </Suspense>
  );
}
