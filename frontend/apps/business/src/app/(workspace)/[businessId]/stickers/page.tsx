import type { Metadata } from 'next';
import { StickersPage } from '@/features/stickers';

export const metadata: Metadata = { title: 'Stickers' };

export default function Page() {
  return <StickersPage />;
}
