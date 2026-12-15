import type { Metadata } from 'next';
import { Suspense } from 'react';
import { StampDetailPage } from '@/features/passport';

export const metadata: Metadata = { title: 'Stamp details' };

export default function Page({ params }: { params: Promise<{ stampId: string }> }) {
  return (
    <Suspense fallback={null}>
      <StampDetailPage params={params} />
    </Suspense>
  );
}
