import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CatalogSkeleton, ProductPage } from '@/features/catalog';

export const metadata: Metadata = { title: 'Product' };

export default function Page({ params }: { params: Promise<{ businessId: string; productId: string }> }) {
  return (
    <Suspense fallback={<CatalogSkeleton editor />}>
      <ProductPage params={params} />
    </Suspense>
  );
}
