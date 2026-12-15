import type { Metadata } from 'next';
import { ParticipationRoute } from '@/features/campaigns';

export const metadata: Metadata = { title: 'Campaign terms' };

// Next 16: params is a promise; the client page unwraps it with use().
export default function Page({ params }: { params: Promise<{ businessId: string; participationId: string }> }) {
  return <ParticipationRoute params={params} />;
}
