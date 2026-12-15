import type { Metadata } from 'next';
import { BoxListPage } from '@/features/box';

export const metadata: Metadata = { title: 'Liwa Box' };

export default function Page() {
  return <BoxListPage />;
}
