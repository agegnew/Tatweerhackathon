import type { Metadata } from 'next';
import { StartPage } from '@/features/onboarding';

export const metadata: Metadata = { title: 'Register your business' };

export default function Page() {
  return <StartPage />;
}
