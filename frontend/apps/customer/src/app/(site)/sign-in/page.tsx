import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SignInPage } from '@/features/auth';

export const metadata: Metadata = { title: 'Sign in to Liwa' };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <SignInPage />
    </Suspense>
  );
}
