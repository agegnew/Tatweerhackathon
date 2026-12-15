import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BoxOrderPage } from '@/features/box';

export const metadata: Metadata = { title: 'Your Liwa Box' };

export default function Page({ params }: { params: Promise<{ orderGroupId: string }> }) {
  return (
    <Suspense fallback={null}>
      <BoxOrderPage params={params} />
    </Suspense>
  );
}
