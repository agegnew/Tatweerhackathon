import type { Metadata } from 'next';
import { HomePage } from '@/features/home';

export const metadata: Metadata = { title: 'Home' };

// Home composes the other areas' cards into its slot (features import each other only through index.ts):
//   biz-money:  <PendingCampaignsCard />, <SimulatedSettlementsCard />   from '@/features/campaigns' / '@/features/settlements'
//   biz-engage: <ReviewsToAnswerCard />                                  from '@/features/reviews'
// Each card checks its own permission and renders nothing when it has nothing to say.
export default function Page() {
  return <HomePage cards={null /* COMPOSE: other areas' Home cards */} />;
}
