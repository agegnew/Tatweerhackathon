import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CatalogPage, CatalogSkeleton } from '@/features/catalog';

export const metadata: Metadata = { title: 'Products' };

// Suspense: the list reads ?add=1 (Home's "Add product" opens the sheet directly).
export default function Page() {
  return (
    <Suspense fallback={<CatalogSkeleton />}>
      <CatalogPage />
    </Suspense>
  );
}
