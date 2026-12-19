import type { Metadata } from 'next';
import { WallPage } from '@/features/wall';

export const metadata: Metadata = { title: 'Live from Liwa', robots: { index: false, follow: false } };

// The big screen: full screen, outside the (site) group. The sales it reads need a region admin's session.
export default function Page() {
  return <WallPage />;
}
