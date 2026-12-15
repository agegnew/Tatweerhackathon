import type { Metadata } from 'next';
import { Suspense } from 'react';
import { UnsubscribePage } from '@/features/notifications';

// The link at the foot of marketing emails and SMS (`${PUBLIC_APP_BASE_URL}/unsubscribe/${token}`, built by the API).
// Outside the app shell on purpose: no sign-in, no account calls, no tab bar. The token must never leak: no referrer,
// no indexing, and the page loads nothing from other origins.
export const metadata: Metadata = {
  title: 'Unsubscribe · Liwa',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={null}>
      <UnsubscribePage params={params} />
    </Suspense>
  );
}
