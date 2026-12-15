'use client';

// /challenges/[challengeId] (FE-020, cust-loyalty §2.6): one challenge with its rules in plain words, the reward text
// from the server, the shops that take part, and (signed in) the server's progress. Rule sentences are display only;
// the progress number is always the server's `count`. "You have a … stamp here" is a fact, never "this counts".
import Link from 'next/link';
import { use, useMemo, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { ApiError } from '@/core/api';
import { photoUrl } from '@/core/photos';
import { useSession } from '@/core/session';
import { IconCheck, IconCheckCircle, IconGift } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { useNow } from '@/core/use-countdown';
import { AskLiwaAbout } from '@/features/guide';
import { challengeState, ProgressLine, RewardLine, RuleTags, StatusPill } from './challenge-parts';
import { challengesCopy } from './challenges-copy';
import {
  activeStamps,
  isNotFound,
  isSoldOut,
  isUsableGrant,
  rewardHref,
  stampFilterKind,
  useOnVisible,
  usePassport,
  useRewards,
  type Challenge,
  type ChallengeProgress,
  type Stamp,
} from './data';
import { ActionBar, ApiTitle, BackLink, ErrorNote, Row, Skeletons, useMapShops, useShopNames, type Shops } from './kit';
import k from './loyalty.module.css';
import { eligibleKinds, ruleSentences, type RuleSentence } from './rules';

export function ChallengePage({ params }: { params: Promise<{ challengeId: string }> }) {
  const { challengeId } = use(params);
  const t = useT(challengesCopy);
  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/challenges" label={t('detail.back')} />
      <ChallengeDetail key={challengeId} id={challengeId} />
    </div>
  );
}

const notPublic = (err: unknown) => isNotFound(err) || (err instanceof ApiError && err.status === 400);

function ChallengeDetail({ id }: { id: string }) {
  const t = useT(challengesCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const { me, checking } = useSession();
  const signedIn = Boolean(me);
  const now = useNow();
  const res = useApi<{ data: Challenge }>(`/challenges/${encodeURIComponent(id)}`);
  const challenge = res.data?.data;
  const base = useMapShops();
  const programId = base.region?.passportProgramId ?? null;
  const pass = usePassport(programId, signedIn);
  const rewards = useRewards(signedIn);

  useOnVisible(() => {
    if (!signedIn) return;
    pass.reload();
    rewards.reload();
  });

  const shopIds = useMemo(() => {
    if (!challenge) return [];
    const ids = [...(challenge.rules.eligibleBusinessIds ?? [])];
    if (challenge.businessId) ids.push(challenge.businessId);
    return ids;
  }, [challenge]);
  const shops = useShopNames(base, shopIds);

  if (res.error && notPublic(res.error)) {
    return (
      <>
        <p className={u.notice}>{t('detail.notFound')}</p>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/challenges">
            {t('title')}
          </Link>
        </ActionBar>
      </>
    );
  }
  if (res.error) return <ErrorNote error={res.error} onRetry={res.reload} />;
  if (!challenge) return <Skeletons heights={[96, 140, 220, 200]} label={t('detail.loading')} radius={20} />;

  const progress = pass.passport?.challengeProgress.find((p) => p.challengeId === challenge.id);
  const state = challengeState(challenge, progress, rewards.items, now);
  const rewardLink = state.grant && isUsableGrant(state.grant) ? rewardHref(rewards.items, challenge.id) : undefined;
  const ids = challenge.rules.eligibleBusinessIds ?? [];
  const names = ids.map((b) => shops.name(b)).filter(Boolean);
  const titleText = pickText(challenge.title, locale).text;
  const planHref = names.length ? `/plan?q=${encodeURIComponent(t('detail.planQuery', { shops: f.list(names) }))}` : '/plan';

  return (
    <>
      <header className={u.stack} style={{ gap: '0.45rem' }}>
        <div className={k.challengeTop}>
          <ApiTitle value={challenge.title} as="h1" className={u.title} />
          <StatusPill challenge={challenge} progress={progress} state={state} showLive />
        </div>
        <p className={`${u.small} ${u.muted}`}>
          {t('detail.dates', { start: f.date(challenge.startsAt, 'medium'), end: f.date(challenge.endsAt, 'medium') })}
          {challenge.rules.ruleVersion !== undefined && <> · {t('detail.terms', { version: challenge.rules.ruleVersion })}</>}
        </p>
        <RuleTags challenge={challenge} />
      </header>

      <ProgressCard challenge={challenge} progress={progress} signedIn={signedIn} checking={checking || (signedIn && pass.loading && !pass.passport)} state={state} />

      <section className={k.card} aria-labelledby="challenge-rules">
        <h2 id="challenge-rules" className={u.h3}>
          {t('detail.whatCounts')}
        </h2>
        <ul className={k.rulesList}>
          {ruleSentences(challenge.rules, challenge.startsAt).map((s) => (
            <li key={s.key}>
              <IconCheck size={18} />
              <span>
                <RuleText sentence={s} />
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className={k.card} aria-labelledby="challenge-reward">
        <h2 id="challenge-reward" className={u.h3} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <IconGift size={20} />
          {t('detail.rewardTitle')}
        </h2>
        {challenge.rewardSummary ? (
          <>
            <p className={k.serverText} lang="en" dir="auto">
              {challenge.rewardSummary}
            </p>
            {isSoldOut(challenge.rewardSummary) && <p className={`${u.small} ${u.muted}`}>{t('detail.soldOut')}</p>}
            <p className={`${u.small} ${u.muted}`}>{t('detail.rewardNote')}</p>
          </>
        ) : (
          <p className={u.muted}>
            <RewardLine summary={undefined} />
          </p>
        )}
      </section>

      <section className={k.section} aria-labelledby="challenge-shops">
        <h2 id="challenge-shops" className={u.h3}>
          {t('detail.shopsTitle', { count: ids.length })}
        </h2>
        {ids.length === 0 ? (
          <p className={u.muted}>{t('detail.anyShop')}</p>
        ) : (
          <div className={k.list}>
            {ids.map((b) => (
              <ShopRow key={b} businessId={b} shops={shops} stamps={signedIn ? pass.stamps : undefined} challenge={challenge} />
            ))}
          </div>
        )}
        {(!challenge.businessId || shops.name(challenge.businessId)) && (
          <p className={`${u.small} ${u.muted}`}>
            {challenge.businessId ? t('detail.sponsorBusiness', { name: shops.name(challenge.businessId) }) : t('detail.sponsorRegion')}
          </p>
        )}
        {titleText && <AskLiwaAbout query={titleText} />}
      </section>

      {rewardLink ? (
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href={rewardLink}>
            {t('detail.openReward')}
          </Link>
        </ActionBar>
      ) : (
        !state.ended &&
        state.started && (
          <ActionBar>
            <Link className={`${u.btn} ${u.btnBlock}`} href={planHref}>
              {t('detail.plan')}
            </Link>
          </ActionBar>
        )
      )}
    </>
  );
}

function ProgressCard({
  challenge,
  progress,
  signedIn,
  checking,
  state,
}: {
  challenge: Challenge;
  progress: ChallengeProgress | undefined;
  signedIn: boolean;
  checking: boolean;
  state: ReturnType<typeof challengeState>;
}) {
  const t = useT(challengesCopy);
  const f = useFormat();
  if (checking) return <Skeletons heights={[96]} label={t('detail.loading')} radius={20} />;
  if (!signedIn) {
    return (
      <Link className={`${u.link} ${k.detailsLink}`} href={`/sign-in?next=${encodeURIComponent(`/challenges/${challenge.id}`)}`}>
        {t('detail.signIn')}
      </Link>
    );
  }

  let body: ReactNode;
  if (progress?.completed) {
    const grant = state.grant;
    body =
      grant && isUsableGrant(grant) ? (
        <p className={k.check}>
          <IconCheckCircle size={20} />
          {t('detail.readyTitle')}
        </p>
      ) : (
        <p className={k.check}>
          <IconCheckCircle size={20} />
          {grant?.status === 'REDEEMED' ? t('detail.used') : t('detail.completed')}
        </p>
      );
  } else if (progress && state.ended) {
    body = <p>{t('reachedOf', { count: progress.count, target: progress.target })}</p>;
  } else if (progress) {
    const left = Math.max(0, progress.target - progress.count);
    const distinct = (challenge.rules.minimumDistinctBusinesses ?? 0) > 1 && (challenge.rules.minimumDistinctBusinesses ?? 0) >= challenge.rules.targetCount;
    const onlyPurchases = eligibleKinds(challenge.rules).every((kind) => kind === 'PURCHASE');
    const date = f.date(challenge.endsAt, 'medium');
    body = (
      <>
        <ProgressLine challenge={challenge} progress={progress} />
        {left > 0 && (
          <p className={`${u.small} ${u.muted}`}>
            {distinct
              ? onlyPurchases
                ? t('toGo.buyShops', { count: left, date })
                : t('toGo.shops', { count: left, date })
              : t('toGo.any', { count: left, date })}
          </p>
        )}
      </>
    );
  } else if (state.ended) {
    return null;
  } else {
    body = <p className={u.muted}>{state.started ? t('detail.notStarted') : t('startsOn', { date: f.date(challenge.startsAt, 'medium') })}</p>;
  }

  return (
    <section className={k.card} aria-labelledby="challenge-progress">
      <h2 id="challenge-progress" className={u.h3}>
        {t('detail.progressTitle')}
      </h2>
      {body}
    </section>
  );
}

function RuleText({ sentence: s }: { sentence: RuleSentence }) {
  const t = useT(challengesCopy);
  const f = useFormat();
  switch (s.key) {
    case 'severalKinds':
      return <>{t('rules.severalKinds', { kinds: f.list(s.kinds.map((kind) => t(`kindNoun.${kind}`))) })}</>;
    case 'distinct':
      return <>{t('rules.distinct', { count: s.count })}</>;
    case 'totalFrom':
      return <>{t('rules.totalFrom', { total: s.total, count: s.count })}</>;
    case 'total':
      return <>{t('rules.total', { total: s.total })}</>;
    case 'minSpend':
      return <>{t('rules.minSpend', { amount: f.money(s.amountMinor) })}</>;
    case 'fromStart':
      return <>{t('rules.fromStart', { date: f.date(s.date, 'medium') })}</>;
    default:
      return <>{t(`rules.${s.key}`)}</>;
  }
}

function ShopRow({ businessId, shops, stamps, challenge }: { businessId: string; shops: Shops; stamps: readonly Stamp[] | undefined; challenge: Challenge }) {
  const t = useT(challengesCopy);
  const name = shops.name(businessId);
  const location = shops.byId.get(businessId);
  const kinds = eligibleKinds(challenge.rules);
  const stamp = stamps ? activeStamps(stamps).find((s) => s.businessId === businessId && kinds.includes(stampFilterKind(s))) : undefined;
  const open = location ? (location.branch.isOpenNow === true ? t('detail.openNow') : t('detail.closedNow')) : null;
  return (
    <Row
      href={`/businesses/${businessId}`}
      lead={
        // eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own
        <img className={k.thumb} src={photoUrl(shops.photo(businessId), 'sm')} alt="" />
      }
      title={<span dir="auto">{name || '…'}</span>}
      sub={
        <>
          {open}
          {stamp && (
            <>
              {open && ' · '}
              <span className={k.check}>
                <IconCheck size={16} />
                {t(`detail.haveStamp.${stampFilterKind(stamp)}`)}
              </span>
            </>
          )}
        </>
      }
    />
  );
}
