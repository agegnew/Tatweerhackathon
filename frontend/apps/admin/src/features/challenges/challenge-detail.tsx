'use client';

// /admin/[regionId]/challenges/[challengeId] (admin-ops §3.14): the frozen terms of a live challenge (public GET), or a
// regional draft saved on this device with a Publish button. Drafts made elsewhere can't be read yet (G4).
import { useRef, useState } from 'react';
import { newIdempotencyKey, type Challenge } from '@liwa/api-client';
import { pickText, useDescribeError, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, Card, ConfirmSheet, EmptyState, ErrorState, LoadingArea, Notice, PageHeader, SkeletonRows, StatusChip } from '@liwa/ui';
import { IconExternal, IconGift, IconTrophy } from '@liwa/ui/icons';
import { appUrl, formatAed } from '@liwa/utils';
import { adminPath, api, isApiError, isNotFound, isRouteMissing } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useDomainLabel } from '@/core/domain';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { useReferenceToast } from '@/core/ui/bits';
import { useQuery } from '@/core/use-query';
import { knownBusinessName } from '@/features/businesses';
import { challengesCopy } from './copy';
import { readDrafts, removeDraft, saveDraft, useRuleSummary } from './shared';

interface Loaded {
  c: Challenge;
  local: boolean;
}

export function ChallengeDetailPage({ challengeId }: { challengeId: string }) {
  const t = useT(challengesCopy);
  const core = useT(coreCopy);
  const { regionId } = useRegion();
  const q = useQuery<Loaded | null>(`challenge:${regionId}:${challengeId}`, async (signal) => {
    try {
      const res = await api.get<{ data: Challenge }>(`/challenges/${encodeURIComponent(challengeId)}`, { signal, quiet: true });
      return { c: res.data, local: false };
    } catch (err) {
      if (!isApiError(err) || err.status !== 404 || isRouteMissing(err)) throw err;
      const draft = readDrafts(regionId).find((d) => d.id === challengeId);
      return draft ? { c: draft, local: true } : null;
    }
  });
  const back = <BackLink href={`/${regionId}/challenges`}>{t('back')}</BackLink>;

  if (q.loading)
    return (
      <div className={u.page}>
        {back}
        <LoadingArea loading label={core('state.loading')} fallback={<SkeletonRows count={3} height={120} />} />
      </div>
    );
  if (q.data === undefined)
    return (
      <div className={u.page}>
        {back}
        <ErrorState error={q.error} onRetry={q.reload} />
      </div>
    );
  if (q.data === null)
    return (
      <div className={u.page}>
        {back}
        <EmptyState icon={<IconTrophy size={26} />} title={t('notFound')} body={t('notFoundBody')} />
      </div>
    );
  return <Detail loaded={q.data} onChanged={(next) => q.setData(() => next)} onGone={q.reload} />;
}

function Detail({ loaded, onChanged, onGone }: { loaded: Loaded; onChanged: (next: Loaded) => void; onGone: () => void }) {
  const t = useT(challengesCopy);
  const label = useDomainLabel();
  const describeGeneric = useDescribeError();
  const { locale } = useLocale();
  const w = useWhen();
  const regionName = useRegionName();
  const { regionId, can } = useRegion();
  const summary = useRuleSummary();
  const toastRef = useReferenceToast();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const { c, local } = loaded;
  const title = pickText(c.title, locale);
  const owner = c.businessId ? knownBusinessName(c.businessId) : undefined;
  const r = c.rules;

  async function publish() {
    setBusy(true);
    setError(null);
    key.current ??= newIdempotencyKey();
    try {
      const res = await api.requestMeta<{ data: Challenge }>('POST', adminPath(regionId, `challenges/${encodeURIComponent(c.id)}/publish`), {
        idempotencyKey: key.current,
      });
      saveDraft(regionId, res.body.data);
      toastRef(t('published'), res.requestId);
      onChanged({ c: res.body.data, local: false });
    } catch (err) {
      if (isNotFound(err)) {
        removeDraft(regionId, c.id);
        setError(t('errors.notFoundInRegion', { region: regionName }));
        onGone();
      } else if (isApiError(err) && err.code === 'CHALLENGE_NOT_DRAFT') {
        removeDraft(regionId, c.id);
        onGone();
      } else if (isApiError(err) && err.code === 'INELIGIBLE') {
        setError(err.details.some((d) => d.field === 'programId') ? t('errors.programInactive') : t('errors.ended'));
      } else setError(describeGeneric(err)?.title ?? null);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  const facts: Array<[string, string]> = [
    [t('card.what'), r.eligibleStampKinds.map((k) => t(`kinds.${k}`)).join(', ')],
    [t('card.howMany'), `${r.targetCount}${r.minimumDistinctBusinesses ? ` · ${t('fields.distinct')}: ${r.minimumDistinctBusinesses}` : ''}`],
    [
      t('card.which'),
      r.eligibleBusinessIds && r.eligibleBusinessIds.length > 0
        ? r.eligibleBusinessIds.map((id) => (knownBusinessName(id) ? pickText(knownBusinessName(id)!, locale).text : `…${id.slice(-6)}`)).join(', ')
        : t('fields.anyBusiness'),
    ],
    ...(r.minimumNetMerchandiseMinor ? ([[t('card.spend'), formatAed(r.minimumNetMerchandiseMinor, locale)]] as Array<[string, string]>) : []),
    [t('card.payments'), r.allowedAssurance.map((a) => t(`assurance.${a}`)).join(' · ')],
    [t('card.dates'), w.range(c.startsAt, c.endsAt)],
    [t('card.earlier'), r.allowHistoricalStamps ? t('summary.historicalYes') : t('summary.historicalNo')],
  ];

  const canPublish = c.status === 'DRAFT' && !c.businessId && can('region.challenges.manage');
  return (
    <div className={u.page}>
      <BackLink href={`/${regionId}/challenges`}>{t('back')}</BackLink>
      <PageHeader
        title={<span lang={title.lang}>{title.text}</span>}
        subtitle={owner ? t('runBy', { name: pickText(owner, locale).text }) : undefined}
        badges={<StatusChip family="Content" value={c.status} label={label('challengeStatus', c.status)} />}
        actions={
          c.status !== 'DRAFT' ? (
            <a className={u.linkButton} href={appUrl('customer', `/challenges/${c.id}`)} target="_blank" rel="noreferrer">
              {t('view')} <IconExternal size={16} />
            </a>
          ) : undefined
        }
      />
      {local && c.status === 'DRAFT' && <Notice tone="info">{t('draftsNote')}</Notice>}
      {error && (
        <Notice tone="danger" live>
          {error}
        </Notice>
      )}
      <div className={u.split}>
        <div className={u.stackLoose}>
          <Card pad as="section">
            <div className={u.stack}>
              <h2 className={u.h3}>{t('summaryTitle')}</h2>
              <p>{summary(r, c.startsAt, c.endsAt)}</p>
            </div>
          </Card>
          <Card pad as="section">
            <div className={u.stack}>
              <h2 className={u.h3}>{t('terms')}</h2>
              <dl className={u.facts}>
                {facts.map(([k, v]) => (
                  <div key={k} className={u.fact}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Card>
        </div>
        <div className={`${u.stackLoose} ${u.sticky}`}>
          <Card pad as="section">
            <div className={u.stack}>
              <h2 className={u.h3}>
                <IconGift size={18} /> {t('reward')}
              </h2>
              <p className={u.small} dir="auto">
                {c.rewardSummary || t('noReward')}
              </p>
              {!c.rewardSummary && <p className={`${u.caption} ${u.muted}`}>{t('rewardNote')}</p>}
            </div>
          </Card>
          {canPublish && (
            <div className={u.desktopOnly}>
              <Button variant="primary" block size="l" disabled={busy} onClick={() => setConfirm(true)}>
                {t('publishChallenge')}
              </Button>
            </div>
          )}
        </div>
      </div>
      {canPublish && (
        <div className={u.actionBar} data-action-bar>
          <Button variant="primary" block disabled={busy} onClick={() => setConfirm(true)}>
            {t('publishChallenge')}
          </Button>
        </div>
      )}
      <ConfirmSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t('confirmTitle', { name: title.text })}
        body={t('confirmBody')}
        effects={[summary(r, c.startsAt, c.endsAt)]}
        confirmLabel={t('confirmLabel')}
        busy={busy}
        onConfirm={publish}
      />
    </div>
  );
}
