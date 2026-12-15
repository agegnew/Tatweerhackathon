import type { Metadata } from 'next';
import { DemoHub } from '@/features/auth';

export const metadata: Metadata = { title: 'Liwa demo accounts', robots: { index: false, follow: false } };

// The one link testers and judges open (README, slide QR): every demo account by app, one tap to sign in.
export default function DemoPage() {
  return <DemoHub />;
}
