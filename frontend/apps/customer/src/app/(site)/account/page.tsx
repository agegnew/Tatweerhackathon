import type { Metadata } from 'next';
import { AccountPage } from '@/features/auth';

export const metadata: Metadata = { title: 'Your Liwa account' };

export default function Page() {
  return <AccountPage />;
}
