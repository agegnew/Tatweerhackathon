import type { Metadata } from 'next';
import { ChallengePage } from '@/features/passport';

export const metadata: Metadata = { title: 'Challenge' };

export default function Page({ params }: { params: Promise<{ challengeId: string }> }) {
  return <ChallengePage params={params} />;
}
