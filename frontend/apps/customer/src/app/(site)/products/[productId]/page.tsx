import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProductPage } from '@/features/storefront';

export const metadata: Metadata = { title: 'Product on Liwa' };

export default function Page({ params }: { params: Promise<{ productId: string }> }) {
  return (
    <Suspense fallback={null}>
      <ProductPage params={params} />
    </Suspense>
  );
}
