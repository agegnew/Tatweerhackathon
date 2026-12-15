import type { Metadata } from 'next';
import { StampDetailPage } from '@/features/passport';

export const metadata: Metadata = { title: 'Stamp details' };

export default function Page({ params }: { params: Promise<{ stampId: string }> }) {
  return <StampDetailPage params={params} />;
}
