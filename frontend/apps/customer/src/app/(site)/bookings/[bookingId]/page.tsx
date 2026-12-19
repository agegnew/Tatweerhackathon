import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BookingPage } from '@/features/harvest';

export const metadata: Metadata = { title: 'Your booking on Liwa' };

export default function Page({ params }: { params: Promise<{ bookingId: string }> }) {
  return (
    <Suspense fallback={null}>
      <BookingPage params={params} />
    </Suspense>
  );
}
