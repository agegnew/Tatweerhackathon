import type { Metadata } from 'next';
import { PendingCampaignsCard } from '@/features/campaigns';
import { ReviewsToAnswerCard } from '@/features/engage';
import { HomePage } from '@/features/home';
import { SimulatedSettlementsCard } from '@/features/settlements';

export const metadata: Metadata = { title: 'Home' };

// Home composes the other areas' cards into its slot (features import each other only through index.ts).
// Each card checks its own permission and renders nothing when it has nothing to say.
export default function Page() {
  return (
    <HomePage
      cards={
        <>
          <ReviewsToAnswerCard />
          <PendingCampaignsCard />
          <SimulatedSettlementsCard />
        </>
      }
    />
  );
}
