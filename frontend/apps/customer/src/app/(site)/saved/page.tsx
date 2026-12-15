import type { Metadata } from 'next';
import { SavedPage } from '@/features/following';

export const metadata: Metadata = { title: 'Shops you follow · Liwa' };

export default function Page() {
  return <SavedPage />;
}
