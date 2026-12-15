import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BootScreen } from '@/core/shell/boot-screen';
import { PickerPage } from '@/features/workspace';

export const metadata: Metadata = { title: 'Your businesses' };

export default function Page() {
  return (
    <Suspense fallback={<BootScreen />}>
      <PickerPage />
    </Suspense>
  );
}
