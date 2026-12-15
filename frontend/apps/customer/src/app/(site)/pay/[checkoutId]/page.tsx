import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PayCheckoutPage } from '@/features/pay';

export const metadata: Metadata = { title: 'Your payment on Liwa' };

export default function Page({ params }: { params: Promise<{ checkoutId: string }> }) {
  return (
    <Suspense fallback={null}>
      <PayCheckoutPage params={params} />
    </Suspense>
  );
}
