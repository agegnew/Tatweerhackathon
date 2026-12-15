import type { Metadata } from 'next';
import { PayLinkPage } from '@/features/pay';

// The merchant's QR opens /pay#<token>. The token stays in the fragment (never sent to a server or in a Referer).
export const metadata: Metadata = { title: 'Pay on Liwa', referrer: 'no-referrer' };

export default function Page() {
  return <PayLinkPage />;
}
