'use client';

// Route adapters for the engage pages that take a path id: the thin server page passes its params promise and the
// client unwraps it with use() inside the page's Suspense boundary.
import { use } from 'react';
import { OfferComposerPage } from './offers/offer-composer';
import { PostComposerPage } from './posts/post-composer';
import { RewardComposerPage } from './rewards/reward-composer';

export function OfferEditRoute({ params }: { params: Promise<{ businessId: string; offerId: string }> }) {
  const { offerId } = use(params);
  return <OfferComposerPage offerId={offerId} />;
}

export function RewardEditRoute({ params }: { params: Promise<{ businessId: string; rewardId: string }> }) {
  const { rewardId } = use(params);
  return <RewardComposerPage rewardId={rewardId} />;
}

export function PostEditRoute({ params }: { params: Promise<{ businessId: string; postId: string }> }) {
  const { postId } = use(params);
  return <PostComposerPage postId={postId} />;
}
