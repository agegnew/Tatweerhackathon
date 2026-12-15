'use client';

// /challenges (FE-020, cust-loyalty §2.5): live challenges for everyone; progress and reward status for a signed-in
// visitor from the server (`challengeProgress`, `/me/rewards`). A challenge with no progress row says "Not started",
// never "0 of 3" from client maths. Ended challenges the visitor took part in stay as history.
import Link from 'next/link';
import { useMemo } from 'react';
import { useT } from '@liwa/i18n';
import { useSession } from '@/core/session';
import u from '@/core/ui/ui.module.css';
import { useNow } from '@/core/use-countdown';
import { ChallengeSummaryCard } from './challenge-parts';
import { challengesCopy } from './challenges-copy';
import { isChallengeEnded, isNotOpened, useChallenges, useOnVisible, usePassport, useRewards, type Challenge, type ChallengeProgress } from './data';
import { ActionBar, ErrorNote, PageTitle, Skeletons, useMapShops } from './kit';
import k from './loyalty.module.css';

export function ChallengesPage() {
  const t = useT(challengesCopy);
  const { me, checking } = useSession();
  const signedIn = Boolean(me);
  const base = useMapShops();
  const programId = base.region?.passportProgramId ?? null;
  const pass = usePassport(programId, signedIn);
  const rewards = useRewards(signedIn);
  const progress = useMemo(() => pass.passport?.challengeProgress ?? [], [pass.passport]);
  const progressIds = useMemo(() => progress.map((p) => p.challengeId), [progress]);
  const challenges = useChallenges(base.region?.id, progressIds);
  const now = useNow();

  useOnVisible(() => {
    challenges.reload();
    if (signedIn) {
      pass.reload();
      rewards.reload();
    }
  });

  const sections = useMemo(() => {
    const byProgress = new Map(progress.map((p) => [p.challengeId, p]));
    const yours: { c: Challenge; p: ChallengeProgress }[] = [];
    const past: { c: Challenge; p: ChallengeProgress }[] = [];
    for (const p of progress) {
      const c = challenges.byId.get(p.challengeId);
      if (!c) continue;
      (isChallengeEnded(c, now) ? past : yours).push({ c, p });
    }
    const more = (challenges.live ?? []).filter((c) => !byProgress.has(c.id) && !isChallengeEnded(c, now));
    return { yours, past, more };
  }, [progress, challenges.byId, challenges.live, now]);

  const passportPending = signedIn && pass.loading && !pass.passport && !isNotOpened(pass.error);
  const loading = checking || challenges.loading || (!challenges.live && !challenges.error) || passportPending;
  const empty = !loading && !challenges.error && sections.yours.length + sections.more.length + sections.past.length === 0;

  return (
    <div className={u.narrow}>
      <PageTitle title={t('title')} other={t('titleOther')} sub={<p className={u.muted}>{t('intro')}</p>} />

      {challenges.error !== undefined && !challenges.live ? (
        <ErrorNote error={challenges.error} onRetry={challenges.reload} />
      ) : base.error !== undefined && !base.region ? (
        <ErrorNote error={base.error} />
      ) : loading ? (
        <Skeletons heights={[168, 168, 168]} label={t('loading')} radius={24} />
      ) : empty ? (
        <>
          <p className={u.notice}>{t('empty')}</p>
          <ActionBar>
            <Link className={`${u.btn} ${u.btnBlock}`} href="/">
              {t('emptyAction')}
            </Link>
          </ActionBar>
        </>
      ) : (
        <>
          {sections.yours.length > 0 && (
            <section className={k.section} aria-labelledby="challenges-yours">
              <h2 id="challenges-yours" className={u.h2}>
                {t('yours')}
              </h2>
              <div className={k.list}>
                {sections.yours.map(({ c, p }) => (
                  <ChallengeSummaryCard key={c.id} challenge={c} progress={p} grants={rewards.items} signedIn={signedIn} now={now} />
                ))}
              </div>
            </section>
          )}
          {sections.more.length > 0 && (
            <section className={k.section} aria-labelledby="challenges-more">
              {sections.yours.length > 0 && (
                <h2 id="challenges-more" className={u.h2}>
                  {t('more')}
                </h2>
              )}
              <div className={k.list}>
                {sections.more.map((c) => (
                  <ChallengeSummaryCard key={c.id} challenge={c} progress={undefined} grants={rewards.items} signedIn={signedIn} now={now} />
                ))}
              </div>
            </section>
          )}
          {sections.past.length > 0 && (
            <section className={k.section} aria-labelledby="challenges-past">
              <h2 id="challenges-past" className={u.h2}>
                {t('past')}
              </h2>
              <div className={k.list}>
                {sections.past.map(({ c, p }) => (
                  <ChallengeSummaryCard key={c.id} challenge={c} progress={p} grants={rewards.items} signedIn={signedIn} now={now} />
                ))}
              </div>
            </section>
          )}
          {pass.error !== undefined && !isNotOpened(pass.error) && <ErrorNote error={pass.error} onRetry={pass.reload} />}
        </>
      )}
    </div>
  );
}
