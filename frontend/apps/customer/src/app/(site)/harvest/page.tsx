import type { Metadata } from 'next';
import { HarvestPage } from '@/features/harvest';

export const metadata: Metadata = {
  title: 'Liwa’s year: book the harvest',
  description: 'Book the first rutab of the season, a Tanbeet kit for your palm, champion dates or Talli and Sadu made for your occasion.',
};

export default function Page() {
  return <HarvestPage />;
}
