import type { Metadata } from 'next';
import { Gallery } from '@/features/design';

// Component gallery (FE-002 verification): public, not indexed, not linked from the navigation.
export const metadata: Metadata = { title: 'Design system', robots: { index: false, follow: false } };

export default function Page() {
  return <Gallery />;
}
