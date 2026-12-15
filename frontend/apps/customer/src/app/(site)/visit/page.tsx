import type { Metadata } from 'next';
import { VisitScanPage } from '@/features/passport';

// The visit code arrives in the URL fragment; never leak it as a referrer.
export const metadata: Metadata = { title: 'Collect a visit stamp', referrer: 'no-referrer' };

export default function Page() {
  return <VisitScanPage />;
}
