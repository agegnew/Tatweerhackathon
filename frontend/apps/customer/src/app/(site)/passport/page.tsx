import type { Metadata } from 'next';
import { PassportPage } from '@/features/passport';

export const metadata: Metadata = { title: 'Your Liwa passport' };

export default function Page() {
  return <PassportPage />;
}
