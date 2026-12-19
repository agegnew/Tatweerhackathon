import type { Metadata } from 'next';
import { TryPage } from '@/features/wall';

export const metadata: Metadata = { title: 'Try Liwa', robots: { index: false, follow: false } };

// What the QR code on the live wall opens.
export default function Page() {
  return <TryPage />;
}
