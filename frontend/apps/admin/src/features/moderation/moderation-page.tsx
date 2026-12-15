'use client';

// /admin/[regionId]/moderation (admin-ops §3.8): tabs "Reported content" (region.content.moderate) and "Help requests"
// (region.support.read), chosen with ?tab=reports|help; each tab shows its count. Tabs the grant can't see aren't drawn.
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ModerationReport } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { ButtonLink, EmptyState, ErrorState, PageHeader, StatusChip, TabPanel, Tabs } from '@liwa/ui';
import { IconFlag } from '@liwa/ui/icons';
import { adminPath, api } from '@/core/api';
import { useDomainLabel } from '@/core/domain';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { AgeText, ListLoading, LoadMore } from '@/core/ui/bits';
import { useList, type ListState } from '@/core/use-query';
import { HelpRequestsList, useHelpList } from '@/features/support';
import { moderationCopy } from './copy';

type Tab = 'reports' | 'help';

export function ModerationPage() {
  const t = useT(moderationCopy);
  const regionName = useRegionName();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { regionId, can } = useRegion();
  const tabs: Tab[] = [...(can('region.content.moderate') ? (['reports'] as const) : []), ...(can('region.support.read') ? (['help'] as const) : [])];
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = asked && tabs.includes(asked) ? asked : tabs[0];

  const reports = useList<ModerationReport>(
    can('region.content.moderate') ? `reports:${regionId}` : null,
    (cursor, signal) =>
      api.get<{ data: ModerationReport[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'moderation'), { query: { limit: 50, cursor }, signal }),
    { fresh: true },
  );
  const help = useHelpList();
  const count = (n: number | undefined, more: boolean) => (n === undefined ? undefined : more ? `${n}+` : String(n));

  return (
    <div className={u.page}>
      <PageHeader title={t('title')} subtitle={t('subtitle', { region: regionName })} />
      {tabs.length > 1 && (
        <Tabs<Tab>
          id="moderation-tabs"
          label={t('tabs')}
          value={tab}
          onChange={(next) => router.replace(`${pathname}?tab=${next}`, { scroll: false })}
          items={tabs.map((v) => ({
            value: v,
            label: v === 'reports' ? t('tabReports') : t('tabHelp'),
            badge: v === 'reports' ? count(reports.data?.length, Boolean(reports.nextCursor)) : count(help.data?.length, Boolean(help.nextCursor)),
          }))}
        />
      )}
      {tabs.length === 1 && <h2 className={u.h2}>{tab === 'reports' ? t('tabReports') : t('tabHelp')}</h2>}
      {tab === 'reports' && (
        <TabPanel tabsId="moderation-tabs" value="reports" active>
          <ReportsList list={reports} />
        </TabPanel>
      )}
      {tab === 'help' && (
        <TabPanel tabsId="moderation-tabs" value="help" active>
          <HelpRequestsList list={help} />
        </TabPanel>
      )}
    </div>
  );
}

function ReportsList({ list }: { list: ListState<ModerationReport> }) {
  const t = useT(moderationCopy);
  if (list.loading) return <ListLoading />;
  if (list.error !== undefined && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data || list.data.length === 0) return <EmptyState icon={<IconFlag size={26} />} title={t('empty')} body={t('emptyBody')} />;
  return (
    <>
      <ul className={u.list}>
        {list.data.map((r) => (
          <ReportRow key={r.id} r={r} />
        ))}
      </ul>
      <LoadMore hasMore={Boolean(list.nextCursor)} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
    </>
  );
}

function ReportRow({ r }: { r: ModerationReport }) {
  const t = useT(moderationCopy);
  const label = useDomainLabel();
  const { regionId } = useRegion();
  const href = `/${regionId}/moderation/${r.id}`;
  return (
    <li className={u.row}>
      <span className={u.rowMain}>
        <span className={u.rowTitle}>
          <StatusChip tone="neutral" label={label('reportType', r.resourceType)} size="s" />
          <Link href={href} className={u.rowLink} dir="auto">
            {r.contentSnapshot?.title || t('titleOf', { type: label('reportType', r.resourceType).toLowerCase() })}
          </Link>
          <StatusChip family="ModerationReport" value={r.status} label={label('reportStatus', r.status)} size="s" />
        </span>
        {r.contentSnapshot?.text && (
          <span className={`${u.small} ${u.clamp2}`} dir="auto">
            {r.contentSnapshot.text}
          </span>
        )}
        <span className={u.rowMeta}>
          <span dir="auto">{t('reported', { reason: r.reason })}</span>
          <AgeText value={r.createdAt} />
        </span>
      </span>
      <span className={u.rowActions}>
        <ButtonLink href={href} variant="primary" size="s">
          {t('review')}
        </ButtonLink>
      </span>
    </li>
  );
}
