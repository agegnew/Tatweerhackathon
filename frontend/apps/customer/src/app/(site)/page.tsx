import type { Metadata } from 'next';
import { HomePage } from '@/features/discovery';

export const metadata: Metadata = {
  title: 'Liwa: buy from the family businesses of Liwa',
  description:
    'Find honey, dates, coffee and crafts from Liwa’s family businesses on the map, order ahead for pickup or pay at the stall, and collect stamps in your Liwa passport.',
};

export default function Page() {
  return <HomePage />;
}
