import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BoxBuilderPage } from '@/features/box';

export const metadata: Metadata = { title: 'Build your Liwa Box' };

export default function Page({ params }: { params: Promise<{ campaignId: string }> }) {
  return (
    <Suspense fallback={null}>
      <BoxBuilderPage params={params} />
    </Suspense>
  );
}
