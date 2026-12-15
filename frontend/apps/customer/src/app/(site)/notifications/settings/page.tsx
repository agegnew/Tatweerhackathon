import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SettingsPage } from '@/features/notifications';

export const metadata: Metadata = { title: 'Message settings · Liwa' };

// SettingsPage reads ?business= and ?from= (useSearchParams), which needs a Suspense boundary with cacheComponents.
export default function Page() {
  return (
    <Suspense fallback={null}>
      <SettingsPage />
    </Suspense>
  );
}
