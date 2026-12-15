'use client';

// Campaign list (admin-programs §2.2): every Liwa Box campaign of the region with its next step. "x shops accepted" is
// loaded lazily for the first 10 cards only. Members who only operate boxes (fulfillment.read, no campaigns.manage)
// get "Boxes to pack" instead.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Campaign, Participation } from '@liwa/api-client';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { ButtonLink, EmptyState, ErrorState, PageHeader, StatusChip } from '@liwa/ui';
import { IconChevronRight, IconGift, IconPlus, ICON_FLIP_RTL } from '@liwa/ui/icons';
import { adminPath, api, fetchAll, seg } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import { ListLoading, LoadMore } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { useList } from '@/core/use-query';
import { NameText, NoAccess, SimulatedBadge, isForbidden } from '@/features/programs';
import { AssignedBoxesPage } from './boxes';
import { campaignsCopy } from './copy';
import { nextStepKey, type CampaignStatus } from './terms';
import s from './campaigns.module.css';

export const CAMPAIGN_TONE: Record<CampaignStatus, 'neutral' | 'info' | 'pending' | 'success' | 'ended' | 'danger'> = {
  DRAFT: 'neutral',
  INVITING: 'pending',
  READY: 'info',
  PUBLISHED: 'success',
  PAUSED: 'pending',
  ENDED: 'ended',
  CANCELLED: 'ended',
};

export function CampaignStatusChip({ status, size }: { status: CampaignStatus; size?: 's' | 'm' }) {
  const t = useT(campaignsCopy);
  return <StatusChip tone={CAMPAIGN_TONE[status] ?? 'neutral'} label={t(`status.${status}`)} size={size} />;
}

export function CampaignsPage() {
  const { can } = useRegion();
  if (!can('region.campaigns.manage')) {
    if (can('region.fulfillment.read')) return <AssignedBoxesPage />;
    return <NoAccess section="nav.campaigns" needs={['region.campaigns.manage']} />;
  }
  return <CampaignList />;
}

function CampaignList() {
  const t = useT(campaignsCopy);
  const core = useT(coreCopy);
  const { regionId } = useRegion();
  const regionName = useRegionName();
  const list = useList<Campaign>(`campaigns:${regionId}`, (cursor, signal) =>
    api.get<{ data: Campaign[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'campaigns'), { query: { limit: 20, cursor }, signal }),
  );

  if (list.error && !list.data && isForbidden(list.error)) return <NoAccess section="nav.campaigns" needs={['region.campaigns.manage']} />;

  const items = list.data ?? [];
  const newButton = (
    <ButtonLink href={`/${regionId}/campaigns/new`} variant="primary" iconStart={<IconPlus size={18} />}>
      {t('newBox')}
    </ButtonLink>
  );
  return (
    <div className={u.page}>
      <PageHeader title={core('nav.campaigns')} subtitle={t('subtitle', { region: regionName })} actions={items.length > 0 ? <span className={u.desktopOnly}>{newButton}</span> : undefined} />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : list.loading ? (
        <ListLoading count={3} height={132} />
      ) : items.length === 0 ? (
        <EmptyState icon={<IconGift size={26} />} title={t('empty.title')} body={t('empty.body')} action={newButton} />
      ) : (
        <>
          <ul className={u.list} aria-busy={list.refreshing || undefined}>
            {items.map((c, i) => (
              <CampaignCard key={c.id} campaign={c} countAccepted={i < 10} />
            ))}
          </ul>
          <LoadMore hasMore={!!list.nextCursor} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
        </>
      )}
      {items.length > 0 && (
        <div className={u.actionBar} data-action-bar>
          <ButtonLink href={`/${regionId}/campaigns/new`} variant="primary" size="l" block iconStart={<IconPlus size={18} />}>
            {t('newBox')}
          </ButtonLink>
        </div>
      )}
    </div>
  );
}

function CampaignCard({ campaign: c, countAccepted }: { campaign: Campaign; countAccepted: boolean }) {
  const t = useT(campaignsCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const w = useWhen();
  const { regionId } = useRegion();
  const [accepted, setAccepted] = useState<number | null>(null);
  const name = pickText(c.name, locale);

  useEffect(() => {
    if (!countAccepted || c.status === 'DRAFT') return;
    const ctl = new AbortController();
    fetchAll<Participation>(adminPath(regionId, `campaigns/${seg(c.id)}/participations`), { limit: 100 }, { signal: ctl.signal, maxPages: 2 }).then(
      (rows) => setAccepted(new Set(rows.filter((p) => p.status === 'ACCEPTED' && p.campaignVersion === c.version).map((p) => p.businessId)).size),
      () => undefined,
    );
    return () => ctl.abort();
  }, [countAccepted, c.id, c.status, c.version, regionId]);

  const r = c.rules;
  const shops = r ? (r.minimumDistinctBusinesses === r.maximumDistinctBusinesses ? String(r.minimumDistinctBusinesses) : t('range', { min: r.minimumDistinctBusinesses, max: r.maximumDistinctBusinesses })) : null;
  return (
    <li className={`${u.row} ${s.campaignRow}`}>
      <div className={u.rowMain}>
        <div className={u.rowTitle}>
          <Link href={`/${regionId}/campaigns/${c.id}`} className={u.rowLink}>
            <NameText value={name} />
          </Link>
          <CampaignStatusChip status={c.status} size="s" />
          <span className={`${u.caption} ${u.muted}`}>{t('termsVersion', { version: c.version })}</span>
        </div>
        <p className={u.rowMeta}>
          <span className={u.tabular}>
            {c.priceMinor !== undefined && r && shops
              ? t('ruleShort', { price: f.money(c.priceMinor), items: r.itemCount, shops })
              : c.priceMinor !== undefined
                ? f.money(c.priceMinor)
                : t('noPrice')}
          </span>
        </p>
        <p className={u.rowMeta}>
          <span>{t('window', { start: w.day(c.startsAt), end: w.day(c.endsAt) })}</span>
          {c.fulfillmentPlan && (
            <span className={u.inline}>
              {t(`mode.${c.fulfillmentPlan.mode}`)} <SimulatedBadge />
            </span>
          )}
        </p>
        <p className={s.nextLine}>
          {t(nextStepKey(c))}
          {accepted !== null && ` ${t('accepted', { count: accepted })}`}
        </p>
      </div>
      <IconChevronRight size={20} className={`${ICON_FLIP_RTL} ${s.chevron}`} aria-hidden="true" />
    </li>
  );
}
