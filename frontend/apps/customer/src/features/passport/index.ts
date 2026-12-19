// Passport, challenges, rewards and visit stamps (cust-loyalty). Routes and other features import from here only.
export { PassportPage } from './passport-page';
export { StampDetailPage } from './stamp-detail-page';
export { VisitCodePage } from './visit-code-page';
export { VisitScanPage } from './visit-scan-page';
export { ChallengesPage } from './challenges-page';
export { ChallengePage } from './challenge-page';
export { RewardsPage } from './rewards-page';
export { RewardPage } from './reward-page';
export { StoryPage } from './story/story-page';
export { StampCard, type StampCardProps } from './stamp-card';
/** For the storefront (owner: cust-discovery): live challenges for this shop + "Collect a visit stamp". */
export { StoreLoyalty } from './store-loyalty';
export {
  activeStamps,
  grantForChallenge,
  isUsableGrant,
  stampKindKey,
  usePassport,
  useRewards,
  type Challenge,
  type ChallengeProgress,
  type Passport,
  type RewardGrant,
  type Stamp,
} from './data';
