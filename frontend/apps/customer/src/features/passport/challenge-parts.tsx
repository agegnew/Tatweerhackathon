'use client';

// Shared pieces of the challenge screens: the status pill, the read-only rule tags, the progress line (server numbers
// only), the reward line, and the challenge card of /challenges.
import Link from 'next/link';
import { useFormat, useT } from '@liwa/i18n';
import u from '@/core/ui/ui.module.css';
import { challengesCopy } from './challenges-copy';
import {
  grantForChallenge,
  hasStarted,
  isChallengeEnded,
  isSoldOut,
  isUsableGrant,
  type Challenge,
  type ChallengeProgress,
  type RewardGrant,
} from './data';
import { ApiTitle, Pill } from './kit';
import k from './loyalty.module.css';
import { eligibleKinds, progressUnit, rewardHeadline } from './rules';

export interface ChallengeState {
  ended: boolean;
  started: boolean;
  grant: RewardGrant | undefined;
}

export function challengeState(challenge: Challenge, progress: ChallengeProgress | undefined, grants: readonly RewardGrant[] | undefined, now: number | null): ChallengeState {
  return {
    ended: isChallengeEnded(challenge, now),
    started: hasStarted(challenge, now),
    grant: progress?.completed ? grantForChallenge(grants, challenge.id) : undefined,
  };
}

/** One status in words: ended, reward ready/used, completed, starts soon, paused, sold out. Live needs no pill. */
export function StatusPill({
  challenge,
  progress,
  state,
  showLive,
}: {
  challenge: Challenge;
  progress?: ChallengeProgress;
  state: ChallengeState;
  /** The detail page names every state, "Live" included. */
  showLive?: boolean;
}) {
  const t = useT(challengesCopy);
  // A finished challenge keeps its reward status after the end date: the reward is still the visitor's.
  if (progress?.completed) {
    if (state.grant && isUsableGrant(state.grant)) return <Pill tone="green">{t('pill.ready')}</Pill>;
    if (state.grant?.status === 'REDEEMED') return <Pill>{t('pill.used')}</Pill>;
    return <Pill tone="green">{t('pill.completed')}</Pill>;
  }
  if (state.ended) return <Pill>{t('pill.ended')}</Pill>;
  if (!state.started) return <Pill tone="amber">{t('pill.soon')}</Pill>;
  if (challenge.status === 'PAUSED') return <Pill tone="amber">{t('pill.paused')}</Pill>;
  if (isSoldOut(challenge.rewardSummary)) return <Pill tone="amber">{t('pill.soldOut')}</Pill>;
  return showLive ? <Pill tone="green">{t('pill.live')}</Pill> : null;
}

/** Read-only tags: which kinds count and how many different shops. */
export function RuleTags({ challenge }: { challenge: Challenge }) {
  const t = useT(challengesCopy);
  const distinct = challenge.rules.minimumDistinctBusinesses ?? 0;
  return (
    <span className={k.tags}>
      {eligibleKinds(challenge.rules).map((kind) => (
        <span key={kind} className={k.tag}>
          {t(`chips.${kind}`)}
        </span>
      ))}
      {distinct > 1 && <span className={k.tag}>{t('chips.shops', { count: distinct })}</span>}
    </span>
  );
}

/** "1 of 3 shops" with a bar, from the server's count and target. */
export function ProgressLine({ challenge, progress, muted }: { challenge: Challenge; progress: ChallengeProgress; muted?: boolean }) {
  const t = useT(challengesCopy);
  const unit = progressUnit(challenge.rules);
  const share = progress.target > 0 ? Math.min(1, progress.count / progress.target) : 0;
  const words = t(`unit.${unit}`, { count: progress.target, done: progress.count });
  return (
    <span className={u.stack} style={{ gap: '0.4rem' }}>
      <span
        className={`${k.bar} ${muted ? k.barMuted : ''}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={progress.target}
        aria-valuenow={progress.count}
        aria-valuetext={words}
      >
        <span style={{ transform: `scaleX(${share})` }} />
      </span>
      <span className={k.progressLine}>
        <span style={{ fontWeight: 600 }}>{words}</span>
      </span>
    </span>
  );
}

/** "Reward: …" with the server's own words (first clause on cards), or "No reward. Just for exploring." */
export function RewardLine({ summary, full }: { summary: string | undefined; full?: boolean }) {
  const t = useT(challengesCopy);
  if (!summary) return <span>{t('noReward')}</span>;
  // Cards show each reward's name ("Demo small coffee gift; Date-farm tasting for two"); the detail shows it all.
  const shown = full
    ? summary
    : summary
        .split(';')
        .map((clause) => rewardHeadline(clause))
        .filter(Boolean)
        .join('; ');
  return (
    <span>
      {t('rewardLabel')}:{' '}
      <bdi lang="en" className={k.serverText}>
        {shown}
      </bdi>
    </span>
  );
}

/** A challenge on /challenges: title, status, tags, progress (or why there is none), dates and reward. */
export function ChallengeSummaryCard({
  challenge,
  progress,
  grants,
  signedIn,
  now,
}: {
  challenge: Challenge;
  progress: ChallengeProgress | undefined;
  grants: readonly RewardGrant[] | undefined;
  signedIn: boolean;
  now: number | null;
}) {
  const t = useT(challengesCopy);
  const f = useFormat();
  const state = challengeState(challenge, progress, grants, now);
  return (
    <Link href={`/challenges/${challenge.id}`} className={`${k.challengeCard} ${state.ended ? k.challengeMuted : ''}`}>
      <span className={k.challengeTop}>
        <ApiTitle value={challenge.title} className={u.h3} />
        <StatusPill challenge={challenge} progress={progress} state={state} />
      </span>
      <RuleTags challenge={challenge} />
      {progress?.completed ? (
        <ProgressLine challenge={challenge} progress={progress} muted={state.ended} />
      ) : !state.started ? (
        <span className={`${u.small} ${u.muted}`}>{t('startsOn', { date: f.date(challenge.startsAt, 'medium') })}</span>
      ) : state.ended ? (
        progress && <span className={`${u.small} ${u.muted}`}>{t('reachedOf', { count: progress.count, target: progress.target })}</span>
      ) : progress ? (
        <ProgressLine challenge={challenge} progress={progress} />
      ) : (
        <span className={`${u.small} ${u.muted}`}>{signedIn ? t('notStarted') : t('signInToTrack')}</span>
      )}
      <span className={k.foot}>
        {state.ended ? t('endedOn', { date: f.date(challenge.endsAt, 'medium') }) : t('endsOn', { date: f.date(challenge.endsAt, 'medium') })}
        {' · '}
        <RewardLine summary={challenge.rewardSummary} />
      </span>
    </Link>
  );
}
