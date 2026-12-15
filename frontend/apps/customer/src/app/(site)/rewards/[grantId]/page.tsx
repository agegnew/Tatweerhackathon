import type { Metadata } from 'next';
import { RewardPage } from '@/features/passport';

export const metadata: Metadata = { title: 'Your reward', referrer: 'no-referrer' };

export default function Page({ params }: { params: Promise<{ grantId: string }> }) {
  return <RewardPage params={params} />;
}
