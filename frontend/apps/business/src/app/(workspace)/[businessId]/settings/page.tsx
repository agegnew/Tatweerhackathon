import type { Metadata } from 'next';
import { SettingsPage } from '@/features/settings';

export const metadata: Metadata = { title: 'Shop settings' };

export default function Page() {
  return <SettingsPage />;
}
