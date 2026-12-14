import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PlanPage } from '@/features/plan';

export const metadata: Metadata = {
  title: 'Plan my day in Liwa',
  description: 'Say who is coming, how long you have and what you love. Liwa builds a route on a 3D map through family businesses that are open while you are there.',
};

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PlanPage />
    </Suspense>
  );
}
