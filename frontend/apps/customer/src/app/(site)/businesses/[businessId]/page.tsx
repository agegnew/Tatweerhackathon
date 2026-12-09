import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StorePage } from '@/features/storefront';

export const metadata: Metadata = { title: 'Store on Liwa' };

export default function Page({ params }: PageProps<'/businesses/[businessId]'>) {
  return (
    <Suspense fallback={null}>
      <StorePage params={params} />
    </Suspense>
  );
}
