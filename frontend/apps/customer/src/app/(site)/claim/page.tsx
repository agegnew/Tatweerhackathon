import type { Metadata } from 'next';
import { ReceiptClaimPage } from '@/features/pay';

// The merchant's "Save to passport" link opens /claim#<code>. The code stays in the fragment.
export const metadata: Metadata = { title: 'Save your purchase on Liwa', referrer: 'no-referrer' };

export default function Page() {
  return <ReceiptClaimPage />;
}
