import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ChallengePage } from '@/features/passport';

export const metadata: Metadata = { title: 'Challenge' };

export default function Page({ params }: { params: Promise<{ challengeId: string }> }) {
  return (
    <Suspense fallback={null}>
      <ChallengePage params={params} />
    </Suspense>
  );
}
