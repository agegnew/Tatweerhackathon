import type { Metadata } from 'next';
import { EventsPage } from '@/features/events';

export const metadata: Metadata = { title: 'Return to Liwa: upcoming events' };

export default function Page() {
  return <EventsPage />;
}
