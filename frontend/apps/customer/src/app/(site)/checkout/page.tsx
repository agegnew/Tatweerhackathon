import type { Metadata } from 'next';
import { CheckoutPage } from '@/features/checkout';

export const metadata: Metadata = { title: 'Check out on Liwa' };

export default function Page() {
  return <CheckoutPage />;
}
