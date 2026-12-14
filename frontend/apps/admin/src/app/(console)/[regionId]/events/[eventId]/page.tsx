'use client';

import { use } from 'react';
import { EditEventPage } from '@/features/events';

export default function Page({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = use(params);
  return <EditEventPage key={eventId} eventId={eventId} />;
}
