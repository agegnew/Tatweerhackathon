import type { Metadata } from 'next';
import { ExplorePage } from '@/features/discovery';

export const metadata: Metadata = {
  title: 'Liwa: the family businesses of Liwa on a 3D map',
  description:
    'Find honey, dates, coffee and crafts from Liwa’s family businesses on a 3D map, plan your day through places that are open, order ahead for pickup and collect stamps in your Liwa passport.',
};

export default function Page() {
  return <ExplorePage />;
}
