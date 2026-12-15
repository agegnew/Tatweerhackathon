'use client';

// Passport rewards tab (biz-engage §3.2.3): what each reward gives, how many were given, until when, the challenge
// that earns it and the private funding note. Draft: Edit, Activate. Active: Pause. Paused: Resume. Ended: none.
import Link from 'next/link';
import { useCallback, useState, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, StatusChip, toast } from '@liwa/ui';
import { IconGift, IconPlus } from '@liwa/ui/icons';
import { useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { activateReward, fetchChallenges, fetchRewards, pauseReward, type Challenge, type Reward } from '../shared/api';
import { useClock } from '../shared/clock';
import { iso } from '../shared/numbers';
import { REWARD_TONE, rewardState } from '../shared/states';
import { codeOf, useProblem, type Problem } from '../shared/errors';
import { ItemList, ItemRow, ListSkeleton, NotVerifiedNote, ProblemText, sharedStyles as sh } from '../shared/ui';
import { rewardsCopy } from './copy';

/** "Collect 3 purchase stamps · at 3 different shops" for a challenge's rules. */
export function useChallengeRule(): (c: Challenge) => string {
  const t = useT(rewardsCopy);
  return useCallback(
    (c: Challenge) => {
      const kinds = c.rules.eligibleStampKinds;
      const kind = kinds.length === 1 ? kinds[0] : 'ANY';
      const parts = [t(`rule.${kind}`, { count: c.rules.targetCount })];
      if ((c.rules.minimumDistinctBusinesses ?? 1) > 1) parts.push(t('rule.shops', { count: c.rules.minimumDistinctBusinesses ?? 1 }));
      return parts.join(' · ');
    },
    [t],
  );
}

export function RewardsList() {
  const t = useT(rewardsCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const biz = useBusiness();
  const now = useClock();
  const canManage = biz.can('rewards.manage');
  const rewards = useBusinessQuery(['engage', 'rewards'], (signal) => fetchRewards(biz.businessId, signal), { refetchOnFocus: true });
  const challenges = useBusinessQuery(['engage', 'challenges', biz.regionId], (signal) => fetchChallenges(biz.businessId, biz.regionId, signal));
  const [pausing, setPausing] = useState<Reward | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, Problem | null>>({});
  const problemOf = useProblem();
  const intent = useIntentKey();
  const base = `/${biz.businessId}/offers/rewards`;

  if (rewards.loading || (rewards.data && now === null)) return <ListSkeleton label={t('loading')} count={2} height={150} />;
  if (rewards.error && !rewards.data) return <ErrorState error={rewards.error} title={t('loadFailed')} onRetry={rewards.reload} />;
  const list = rewards.data ?? [];
  const clock = now ?? 0;
  const all = [...(challenges.data?.regional ?? []), ...(challenges.data?.shop ?? [])];
  const shopIds = new Set((challenges.data?.shop ?? []).map((c) => c.id));

  const counter = biz.can('rewards.redeem') ? (
    <p className={sh.note}>
      {t('counterNote')} <Link href={`/${biz.businessId}/counter`}>{t('openCounter')}</Link>
    </p>
  ) : (
    <p className={sh.note}>{t('counterNote')}</p>
  );

  if (list.length === 0) {
    return (
      <>
        <p className={sh.note}>{t('intro')}</p>
        <EmptyState
          icon={<IconGift size={26} />}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={
            canManage ? (
              <ButtonLink href={`${base}/new`} variant="primary">
                {t('createFirst')}
              </ButtonLink>
            ) : undefined
          }
        />
      </>
    );
  }

  async function act(r: Reward, kind: 'activate' | 'pause') {
    setBusyId(r.id);
    setProblems((prev) => ({ ...prev, [r.id]: null }));
    try {
      const updated =
        kind === 'activate'
          ? await activateReward(biz.businessId, r.id, intent.keyFor({ activate: r.id, status: r.status }))
          : await pauseReward(biz.businessId, r.id, intent.keyFor({ pause: r.id, status: r.status }));
      intent.reset();
      rewards.setData((prev) => prev?.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)));
      toast.success(kind === 'pause' ? t('toast.paused') : r.status === 'PAUSED' ? t('toast.resumed') : t('toast.activated'));
      setPausing(null);
    } catch (err) {
      setProblems((prev) => ({
        ...prev,
        [r.id]: problemOf(err, {
          UNFUNDED_REWARD: t('err.funding'),
          REWARD_CAPACITY_EXHAUSTED: t('err.exhausted', { cap: r.quantityCap }),
          INELIGIBLE: t('err.badChallenge'),
        }),
      }));
      setPausing(null);
      const code = codeOf(err);
      if (code === 'REWARD_NOT_ACTIVE' || code === 'REWARD_ENDED' || code === 'REWARD_NOT_DRAFT') rewards.reload();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={p.list} data-action-bar={canManage ? '' : undefined}>
      <p className={sh.note}>{t('intro')}</p>
      <NotVerifiedNote />
      <ItemList>
        {list.map((r) => {
          const state = rewardState(r, clock);
          const challenge = r.challengeId ? all.find((c) => c.id === r.challengeId) : undefined;
          const challengeLine = !r.challengeId
            ? t('noChallenge')
            : challenge
              ? `${t('forChallenge', { title: iso(pickText(challenge.title, locale).text) })} ${shopIds.has(challenge.id) ? t('shopChallenge') : t('liwaChallenge')}`
              : t('linkedChallenge');
          const actions: ReactNode[] = [];
          if (canManage) {
            if (state === 'DRAFT' || state === 'PAUSED') {
              actions.push(
                <Button
                  key="activate"
                  variant="primary"
                  size="s"
                  loading={busyId === r.id}
                  disabled={!biz.isVerified || busyId !== null}
                  onClick={() => void act(r, 'activate')}
                >
                  {state === 'DRAFT' ? t('action.activate') : t('action.resume')}
                </Button>,
              );
            }
            if (state === 'ACTIVE') {
              actions.push(
                <Button key="pause" variant="secondary" size="s" disabled={busyId !== null} onClick={() => setPausing(r)}>
                  {t('action.pause')}
                </Button>,
              );
            }
          }
          return (
            <ItemRow
              key={r.id}
              href={`${base}/${r.id}`}
              title={(locale === 'ar' && r.title.ar?.trim()) || r.title.en}
              titleLang={locale === 'ar' && r.title.ar ? 'ar' : 'en'}
              status={<StatusChip tone={REWARD_TONE[state]} label={t(`state.${state}`)} size="s" />}
              lines={[
                `${t(`kind.${r.kind}`)} · ${t('given', { issued: r.issuedCount, cap: r.quantityCap })} · ${t('until', { date: iso(f.date(r.validUntil)) })}`,
                challengeLine,
                r.fundingReference?.trim() ? t('funding', { text: iso(r.fundingReference.trim()) }) : t('noFunding'),
              ]}
              footer={problems[r.id] ? <ProblemText problem={problems[r.id]} className={sh.rowActions} /> : undefined}
              actions={actions.length ? actions : undefined}
            />
          );
        })}
      </ItemList>
      {counter}

      {canManage && (
        <div className={p.actionBar}>
          <ButtonLink href={`${base}/new`} variant="primary" size="l" iconStart={<IconPlus size={20} />}>
            {t('new')}
          </ButtonLink>
        </div>
      )}

      <ConfirmSheet
        open={pausing !== null}
        onClose={() => setPausing(null)}
        title={t('pauseTitle')}
        body={t('pauseBody')}
        confirmLabel={t('pauseConfirm')}
        busy={busyId !== null}
        onConfirm={() => (pausing ? act(pausing, 'pause') : undefined)}
      />
    </div>
  );
}
