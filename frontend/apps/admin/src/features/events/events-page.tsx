'use client';

// /admin/[regionId]/events (admin-ops §3.11): the region's own events in every status (editable), and all public
// events of the region (read-only, including businesses' events). One primary action: New event.
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { Business, LiwaEvent } from '@liwa/api-client';
import type { ReactNode } from 'react';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { ButtonLink, EmptyState, ErrorState, Notice, PageHeader, StatusChip, TabPanel, Tabs } from '@liwa/ui';
import { IconCalendar, IconExternal, IconPlus } from '@liwa/ui/icons';
import { appUrl } from '@liwa/utils';
import { adminPath, api } from '@/core/api';
import { useDomainLabel } from '@/core/domain';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { ListLoading, LoadMore } from '@/core/ui/bits';
import { useList, useQuery, type ListState } from '@/core/use-query';
import { rememberBusinesses } from '@/features/businesses';
import { eventsCopy } from './copy';
import { useOrganizer, usePlaceText, usePriceText, type EventsPage as EventsResponse } from './shared';

type Tab = 'region' | 'public';

export function EventsPage() {
  const t = useT(eventsCopy);
  const regionName = useRegionName();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { regionId } = useRegion();
  const tab: Tab = params.get('tab') === 'public' ? 'public' : 'region';

  // Business names for "Organized by …" (public verified list; cached for the session).
  useQuery(`events-biz-names:${regionId}`, async (signal) => {
    const res = await api.get<{ data: Business[] }>('/businesses', { query: { regionId, limit: 100 }, signal });
    rememberBusinesses(res.data);
    return res.data.length;
  });

  const own = useList<LiwaEvent>(
    `events:${regionId}`,
    (cursor, signal) => api.get<EventsResponse>(adminPath(regionId, 'events'), { query: { limit: 50, cursor }, signal }),
    { fresh: true },
  );
  const pub = useList<LiwaEvent>(tab === 'public' ? `public-events:${regionId}` : null, (cursor, signal) =>
    api.get<EventsResponse>('/events', { query: { regionId, limit: 50, cursor }, signal }),
  );

  return (
    <div className={u.page}>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle', { region: regionName })}
        actions={
          <ButtonLink href={`/${regionId}/events/new`} variant="primary" iconStart={<IconPlus size={18} />}>
            {t('new')}
          </ButtonLink>
        }
      />
      <Tabs<Tab>
        id="events-tabs"
        label={t('tabs')}
        value={tab}
        onChange={(next) => router.replace(next === 'public' ? `${pathname}?tab=public` : pathname, { scroll: false })}
        items={[
          { value: 'region', label: t('tabRegion') },
          { value: 'public', label: t('tabPublic') },
        ]}
      />
      <TabPanel tabsId="events-tabs" value={tab} active>
        {tab === 'region' ? (
          <EventList
            list={own}
            regional
            empty={
              <EmptyState
                icon={<IconCalendar size={26} />}
                title={t('empty')}
                body={t('emptyBody')}
                action={
                  <ButtonLink href={`/${regionId}/events/new`} variant="primary" iconStart={<IconPlus size={18} />}>
                    {t('new')}
                  </ButtonLink>
                }
              />
            }
          />
        ) : (
          <div className={u.stack}>
            <Notice tone="info">{t('publicNote')}</Notice>
            <EventList list={pub} regional={false} empty={<EmptyState icon={<IconCalendar size={26} />} title={t('emptyPublic', { region: regionName })} />} />
          </div>
        )}
      </TabPanel>
    </div>
  );
}

function EventList({ list, regional, empty }: { list: ListState<LiwaEvent>; regional: boolean; empty: ReactNode }) {
  if (list.loading) return <ListLoading />;
  if (list.error !== undefined && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data || list.data.length === 0) return <>{empty}</>;
  return (
    <>
      <ul className={u.list}>
        {list.data.map((e) => (
          <EventRow key={e.id} e={e} regional={regional} />
        ))}
      </ul>
      <LoadMore hasMore={Boolean(list.nextCursor)} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
    </>
  );
}

function EventRow({ e, regional }: { e: LiwaEvent; regional: boolean }) {
  const t = useT(eventsCopy);
  const label = useDomainLabel();
  const w = useWhen();
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const price = usePriceText();
  const place = usePlaceText();
  const organizer = useOrganizer();
  const title = pickText(e.title, locale);
  const other = pickText(e.title, locale === 'ar' ? 'en' : 'ar');
  const editable = regional && (e.status === 'DRAFT' || e.status === 'PUBLISHED');
  const href = regional ? `/${regionId}/events/${e.id}` : appUrl('customer', `/events/${e.id}`);
  const bits = [w.range(e.startsAt, e.endsAt), place(e), price(e.priceMinor), regional ? '' : organizer(e, false)].filter(Boolean);

  return (
    <li className={u.row}>
      <span className={u.rowMain}>
        <span className={u.rowTitle}>
          {regional ? (
            <Link href={href} className={u.rowLink} lang={title.lang}>
              {title.text}
            </Link>
          ) : (
            <a href={href} className={u.rowLink} lang={title.lang} target="_blank" rel="noreferrer">
              {title.text}
            </a>
          )}
          <StatusChip family="Content" value={e.status} label={label('eventStatus', e.status)} size="s" />
        </span>
        {other.text && other.text !== title.text && (
          <span className={u.rowArabic} lang={other.lang}>
            {other.text}
          </span>
        )}
        <span className={u.rowMeta}>
          {bits.map((b) => (
            <span key={b} dir="auto">
              {b}
            </span>
          ))}
        </span>
      </span>
      <span className={u.rowActions}>
        {editable && (
          <ButtonLink href={href} variant="secondary" size="s">
            {t('edit')}
          </ButtonLink>
        )}
        {e.status !== 'DRAFT' && (
          <a className={u.linkButton} href={appUrl('customer', `/events/${e.id}`)} target="_blank" rel="noreferrer">
            {t('view')} <IconExternal size={16} />
          </a>
        )}
      </span>
    </li>
  );
}
