import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MakerPage } from '@/features/maker';

export const metadata: Metadata = { title: 'Meet the maker, Liwa' };

// Short on purpose: this address is printed as a QR code on a product. Outside the (site) group, so it is full screen.
export default function Page({ params }: { params: Promise<{ productId: string }> }) {
  return (
    <Suspense fallback={null}>
      <MakerPage params={params} />
    </Suspense>
  );
}
