import type { Metadata } from 'next';
import { ExplorePage } from '@/features/discovery';

export const metadata: Metadata = { title: 'Explore Liwa on the map' };

export default function Page() {
  return <ExplorePage />;
}
