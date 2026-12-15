import type { Metadata } from 'next';
import { Suspense } from 'react';
import { WalletPage } from '@/features/wallet';

export const metadata: Metadata = { title: 'Demo wallet on Liwa' };

// WalletPage reads ?back= (the payment to return to) with useSearchParams, which needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <WalletPage />
    </Suspense>
  );
}
