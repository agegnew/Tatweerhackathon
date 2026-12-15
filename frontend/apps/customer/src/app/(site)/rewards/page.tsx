import type { Metadata } from 'next';
import { RewardsPage } from '@/features/passport';

export const metadata: Metadata = { title: 'Your Liwa rewards' };

export default function Page() {
  return <RewardsPage />;
}
