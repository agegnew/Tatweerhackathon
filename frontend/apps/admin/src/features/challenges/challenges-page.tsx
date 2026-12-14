'use client';

// /admin/[regionId]/challenges (admin-ops §3.13): live challenges of the region (public list, split into regional and
// business-run), plus regional drafts saved on this device (the API has no regional list yet, G4).
import Link from 'next/link';
import { useState } from 'react';
import type { Business, Challenge } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, Card, EmptyState, ErrorState, PageHeader, StatusChip, toast } from '@liwa/ui';
import { IconPlus, IconTrophy } from '@liwa/ui/icons';
import { api } from '@/core/api';
import { useDomainLabel } from '@/core/domain';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { ListLoading, LoadMore } from '@/core/ui/bits';
import { useList, useQuery } from '@/core/use-query';
import { knownBusinessName, rememberBusinesses } from '@/features/businesses';
import { challengesCopy } from './copy';
import { readDrafts, removeDraft, useRuleSummary } from './shared';

export function ChallengesPage() {
  const t = useT(challengesCopy);
  const regionName = useRegionName();
  const { regionId } = useRegion();
  const [drafts, setDrafts] = useState<Challenge[]>(() => (typeof window === 'undefined' ? [] : readDrafts(regionId)));

  useQuery(`challenge-biz-names:${regionId}`, async (signal) => {
    const res = await api.get<{ data: Business[] }>('/businesses', { query: { regionId, limit: 100 }, signal });
    rememberBusinesses(res.data);
    return res.data.length;
  });
  const live = useList<Challenge>(
    `challenges:${regionId}`,
    (cursor, signal) => api.get<{ data: Challenge[]; page?: { nextCursor: string | null } }>('/challenges', { query: { regionId, limit: 50, cursor }, signal }),
    { fresh: true },
  );

  const liveIds = new Set((live.data ?? []).map((c) => c.id));
  // A device draft that is now live is shown once, in the live list.
  const localDrafts = drafts.filter((d) => d.status === 'DRAFT' && !liveIds.has(d.id));
  const regional = (live.data ?? []).filter((c) => !c.businessId);
  const business = (live.data ?? []).filter((c) => c.businessId);
  const newButton = (
    <ButtonLink href={`/${regionId}/challenges/new`} variant="primary" iconStart={<IconPlus size={18} />}>
      {t('new')}
    </ButtonLink>
  );

  return (
    <div className={u.page}>
      <PageHeader title={t('title')} subtitle={t('subtitle', { region: regionName })} actions={newButton} />

      {localDrafts.length > 0 && (
        <section className={u.stack} aria-labelledby="ch-drafts">
          <h2 id="ch-drafts" className={u.h2}>
            {t('drafts')}
          </h2>
          <p className={`${u.small} ${u.muted}`}>{t('draftsNote')}</p>
          <ul className={u.list}>
            {localDrafts.map((c) => (
              <ChallengeRow
                key={c.id}
                c={c}
                onDiscard={() => {
                  removeDraft(regionId, c.id);
                  setDrafts(readDrafts(regionId));
                  toast.info(t('discarded'));
                }}
              />
            ))}
          </ul>
        </section>
      )}

      {live.loading ? (
        <ListLoading />
      ) : live.error !== undefined && !live.data ? (
        <ErrorState error={live.error} onRetry={live.reload} />
      ) : (
        <>
          <section className={u.stack} aria-labelledby="ch-region">
            <h2 id="ch-region" className={u.h2}>
              {t('region')}
            </h2>
            {regional.length === 0 ? (
              <EmptyState icon={<IconTrophy size={26} />} title={t('empty')} body={t('emptyBody')} action={localDrafts.length === 0 ? newButton : undefined} />
            ) : (
              <ul className={u.list}>
                {regional.map((c) => (
                  <ChallengeRow key={c.id} c={c} />
                ))}
              </ul>
            )}
          </section>
          <section className={u.stack} aria-labelledby="ch-business">
            <h2 id="ch-business" className={u.h2}>
              {t('businesses')}
            </h2>
            {business.length === 0 ? (
              <Card pad>
                <p className={`${u.small} ${u.muted}`}>{t('noBusinessChallenges')}</p>
              </Card>
            ) : (
              <ul className={u.list}>
                {business.map((c) => (
                  <ChallengeRow key={c.id} c={c} />
                ))}
              </ul>
            )}
          </section>
          <LoadMore hasMore={Boolean(live.nextCursor)} loading={live.loadingMore} error={live.moreError} onLoad={live.loadMore} />
        </>
      )}
    </div>
  );
}

function ChallengeRow({ c, onDiscard }: { c: Challenge; onDiscard?: () => void }) {
  const t = useT(challengesCopy);
  const label = useDomainLabel();
  const { locale } = useLocale();
  const w = useWhen();
  const { regionId } = useRegion();
  const summary = useRuleSummary();
  const title = pickText(c.title, locale);
  const owner = c.businessId ? knownBusinessName(c.businessId) : undefined;
  const href = `/${regionId}/challenges/${c.id}`;
  return (
    <li className={u.row}>
      <span className={u.rowMain}>
        <span className={u.rowTitle}>
          <Link href={href} className={u.rowLink} lang={title.lang}>
            {title.text}
          </Link>
          <StatusChip family="Content" value={c.status} label={label('challengeStatus', c.status)} size="s" />
        </span>
        <span className={`${u.small} ${u.clamp2}`}>{summary(c.rules, c.startsAt, c.endsAt)}</span>
        <span className={u.rowMeta}>
          <span>{w.range(c.startsAt, c.endsAt)}</span>
          {c.status !== 'DRAFT' && <span dir="auto">{c.rewardSummary || t('noReward')}</span>}
          {owner && <span>{t('runBy', { name: pickText(owner, locale).text })}</span>}
        </span>
      </span>
      <span className={u.rowActions}>
        {onDiscard ? (
          <>
            <ButtonLink href={href} variant="primary" size="s">
              {t('open')}
            </ButtonLink>
            <Button variant="ghost" size="s" onClick={onDiscard}>
              {t('discard')}
            </Button>
          </>
        ) : null}
      </span>
    </li>
  );
}
