import type { Metadata } from 'next';
import { StoryPage } from '@/features/passport';

export const metadata: Metadata = { title: 'My Liwa story' };

// Full screen, outside the (site) group: the film of the signed-in visitor's own stamps.
export default function Page() {
  return <StoryPage />;
}
