'use client';

// Offers tab (biz-engage §3.2.1): status filters, one row per offer with its terms in plain words, the actions its
// state allows, and "New offer" pinned at the bottom. Status is derived from status + window (states.ts).
import { useState, type ReactNode } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, StatusChip, toast } from '@liwa/ui';
import { IconMegaphone, IconPlus, IconTag } from '@liwa/ui/icons';
import { useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { fetchCatalog, fetchOffers, pauseOffer, publishOffer, type Offer } from '../shared/api';
import { currentTime, useClock } from '../shared/clock';
import { engageCopy } from '../shared/copy';
import { codeOf, useProblem, type Problem } from '../shared/errors';
import { iso } from '../shared/numbers';
import { OFFER_TONE, offerState, type OfferState } from '../shared/states';
import { FilterChips, ItemList, ItemRow, ListSkeleton, NotVerifiedNote, ProblemText, sharedStyles as sh } from '../shared/ui';
import { offersCopy } from './copy';
import { useOfferWords } from './offer-text';

type Filter = 'ALL' | OfferState;
const FILTERS: readonly Filter[] = ['ALL', 'LIVE', 'SCHEDULED', 'DRAFT', 'PAUSED', 'ENDED'];

export function OffersList() {
  const t = useT(offersCopy);
  const te = useT(engageCopy);
  const f = useFormat();
  const biz = useBusiness();
  const now = useClock();
  const canManage = biz.can('offers.manage');
  const offers = useBusinessQuery(['engage', 'offers'], (signal) => fetchOffers(biz.businessId, signal), { refetchOnFocus: true });
  const catalog = useBusinessQuery(biz.can('products.read') ? ['engage', 'catalog'] : null, (signal) => fetchCatalog(biz.businessId, signal));
  const words = useOfferWords(catalog.data);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [pausing, setPausing] = useState<Offer | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, Problem | null>>({});
  const problemOf = useProblem();
  const intent = useIntentKey();
  const base = `/${biz.businessId}/offers`;

  if (offers.loading || (offers.data && now === null)) return <ListSkeleton label={t('loading')} count={3} height={132} />;
  if (offers.error && !offers.data) return <ErrorState error={offers.error} title={t('loadFailed')} onRetry={offers.reload} />;
  const list = offers.data ?? [];
  const clock = now ?? 0;

  const newButton = canManage ? (
    <ButtonLink href={`${base}/new`} variant="primary" size="l" iconStart={<IconPlus size={20} />}>
      {t('new')}
    </ButtonLink>
  ) : null;

  if (list.length === 0) {
    return (
      <>
        <NotVerifiedNote />
        <EmptyState
          icon={<IconTag size={26} />}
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

  const withState = list.map((o) => ({ o, state: offerState(o, clock) }));
  const counts = FILTERS.reduce<Record<Filter, number>>(
    (acc, k) => ({ ...acc, [k]: k === 'ALL' ? withState.length : withState.filter((x) => x.state === k).length }),
    {} as Record<Filter, number>,
  );
  const shown = filter === 'ALL' ? withState : withState.filter((x) => x.state === filter);

  async function act(o: Offer, kind: 'publish' | 'pause') {
    setBusyId(o.id);
    setProblems((prev) => ({ ...prev, [o.id]: null }));
    try {
      const updated =
        kind === 'publish'
          ? await publishOffer(biz.businessId, o.id, intent.keyFor({ publish: o.id, version: o.version }))
          : await pauseOffer(biz.businessId, o.id, intent.keyFor({ pause: o.id, version: o.version }));
      intent.reset();
      offers.setData((prev) => prev?.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)));
      if (kind === 'pause') toast.success(t('toast.paused'));
      else if (Date.parse(updated.startsAt) > currentTime()) toast.success(t('toast.scheduled', { date: iso(f.dateTime(updated.startsAt)) }));
      else toast.success(t('toast.published'));
      setPausing(null);
    } catch (err) {
      const problem = problemOf(err, {
        INVALID_TRANSITION: kind === 'publish' ? t('err.cantPublish') : t('err.cantPause'),
        OFFER_NOT_PUBLISHABLE: t('err.cantPublish'),
      });
      setProblems((prev) => ({ ...prev, [o.id]: problem }));
      setPausing(null);
      if (codeOf(err) === 'INVALID_TRANSITION') offers.reload();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={p.list} data-action-bar={canManage ? '' : undefined}>
      <NotVerifiedNote />
      <FilterChips<Filter>
        label={t('filterLabel')}
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((k) => ({ value: k, label: t(`filter.${k}`), count: counts[k] }))}
      />
      {shown.length === 0 ? (
        <EmptyState
          icon={<IconTag size={26} />}
          title={t('emptyFilter')}
          secondaryAction={
            <Button variant="ghost" onClick={() => setFilter('ALL')}>
              {t('showAll')}
            </Button>
          }
        />
      ) : (
        <ItemList>
          {shown.map(({ o, state }) => {
            const busy = busyId === o.id;
            const when =
              state === 'SCHEDULED'
                ? t('when.starts', { date: f.dateTime(o.startsAt) })
                : state === 'ENDED'
                  ? t('when.ended', { date: f.dateTime(o.endsAt) })
                  : state === 'LIVE'
                    ? t('when.ends', { date: f.dateTime(o.endsAt) })
                    : t('when.window', { start: f.dateTime(o.startsAt), end: f.dateTime(o.endsAt) });
            const usage = o.usage
              ? [t('used', { count: o.usage.applied }), o.usage.reserved > 0 ? t('held', { count: o.usage.reserved }) : null].filter(Boolean).join(' · ')
              : null;
            const actions: ReactNode[] = [];
            if (canManage) {
              if (state === 'DRAFT' || state === 'PAUSED') {
                actions.push(
                  <Button key="pub" variant="primary" size="s" loading={busy} disabled={!biz.isVerified || busyId !== null} onClick={() => void act(o, 'publish')}>
                    {state === 'DRAFT' ? t('action.publish') : t('action.publishAgain')}
                  </Button>,
                );
              }
              if (state === 'LIVE' || state === 'SCHEDULED') {
                actions.push(
                  <Button key="pause" variant="secondary" size="s" disabled={busyId !== null} onClick={() => setPausing(o)}>
                    {t('action.pause')}
                  </Button>,
                );
                if (biz.can('content.write')) {
                  actions.push(
                    <ButtonLink key="promote" href={`/${biz.businessId}/posts/new?kind=LIVE_OFFER&offerId=${o.id}`} variant="ghost" size="s" iconStart={<IconMegaphone size={18} />}>
                      {t('action.promote')}
                    </ButtonLink>,
                  );
                }
              }
              if (state === 'ENDED') {
                actions.push(
                  <ButtonLink key="copy" href={`${base}/new?copy=${o.id}`} variant="secondary" size="s">
                    {t('action.copy')}
                  </ButtonLink>,
                );
              }
            }
            return (
              <ItemRow
                key={o.id}
                href={`${base}/${o.id}`}
                title={pickTitle(o, f.locale)}
                titleLang={f.locale === 'ar' && o.title.ar ? 'ar' : 'en'}
                status={<StatusChip tone={OFFER_TONE[state]} label={t(`state.${state}`)} size="s" />}
                lines={[words.headline(o), `${words.limits(o)} · ${words.audience(o)}`, `${when} ${te('uae')}`, usage]}
                footer={problems[o.id] ? <ProblemText problem={problems[o.id]} className={sh.rowActions} /> : undefined}
                actions={actions.length ? actions : undefined}
              />
            );
          })}
        </ItemList>
      )}

      {newButton && <div className={`${p.actionBar}`}>{newButton}</div>}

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

function pickTitle(o: Offer, locale: 'en' | 'ar'): string {
  return (locale === 'ar' && o.title.ar?.trim()) || o.title.en;
}
