import type { Metadata } from 'next';
import { InboxPage } from '@/features/notifications';

export const metadata: Metadata = { title: 'Notifications on Liwa' };

export default function Page() {
  return <InboxPage />;
}
