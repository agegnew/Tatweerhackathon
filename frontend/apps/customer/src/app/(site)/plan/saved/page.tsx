import type { Metadata } from 'next';
import { SavedRoutesPage } from '@/features/plan';

export const metadata: Metadata = {
  title: 'Your saved routes · Liwa',
  description: 'The routes you saved from Plan my day and the Liwa Guide.',
};

export default function Page() {
  return <SavedRoutesPage />;
}
