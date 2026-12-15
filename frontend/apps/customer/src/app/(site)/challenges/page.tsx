import type { Metadata } from 'next';
import { ChallengesPage } from '@/features/passport';

export const metadata: Metadata = { title: 'Liwa challenges' };

export default function Page() {
  return <ChallengesPage />;
}
