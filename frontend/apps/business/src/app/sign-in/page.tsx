import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SignInPage } from '@/features/auth';
import { BootScreen } from '@/core/shell/boot-screen';

export const metadata: Metadata = { title: 'Sign in' };

export default function Page() {
  return (
    <Suspense fallback={<BootScreen />}>
      <SignInPage />
    </Suspense>
  );
}
