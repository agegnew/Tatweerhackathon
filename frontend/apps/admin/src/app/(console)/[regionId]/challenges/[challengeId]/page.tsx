'use client';

import { use } from 'react';
import { ChallengeDetailPage } from '@/features/challenges';

export default function Page({ params }: { params: Promise<{ challengeId: string }> }) {
  const { challengeId } = use(params);
  return <ChallengeDetailPage key={challengeId} challengeId={challengeId} />;
}
