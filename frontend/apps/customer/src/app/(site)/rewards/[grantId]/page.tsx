import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RewardPage } from '@/features/passport';

export const metadata: Metadata = { title: 'Your reward', referrer: 'no-referrer' };

export default function Page({ params }: { params: Promise<{ grantId: string }> }) {
  return (
    <Suspense fallback={null}>
      <RewardPage params={params} />
    </Suspense>
  );
}
