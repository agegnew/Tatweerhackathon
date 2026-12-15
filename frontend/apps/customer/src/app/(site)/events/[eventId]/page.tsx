import type { Metadata } from 'next';
import { Suspense } from 'react';
import { EventPage } from '@/features/events';

export const metadata: Metadata = { title: 'Event in Liwa' };

export default function Page({ params }: { params: Promise<{ eventId: string }> }) {
  return (
    <Suspense fallback={null}>
      <EventPage params={params} />
    </Suspense>
  );
}
