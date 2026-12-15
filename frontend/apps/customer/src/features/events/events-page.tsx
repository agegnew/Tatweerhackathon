'use client';

// /events: Return to Liwa (FE-032 customer side). Upcoming regional and merchant events, grouped by the UAE calendar
// date. Only what organizers published is shown: no booking engine, no invented events. Cancelled and ended events
// never appear here (the API leaves them out). The regional news opt-in starts off and is never touched by viewing.
import Link from 'next/link';
import { useLocale, useT } from '@liwa/i18n';
import { IconCalendar } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { BackLink, discoveryCopy, ErrorNote, LiveSegments, localName, monthYear, Skeletons, useLocationIndex, useMinuteClock, usePaged } from '@/features/discovery';
import { AskLiwaAbout } from '@/features/guide';
import { NewsSwitches } from '@/features/notifications';
import { eventsCopy } from './copy';
import { EventRow } from './event-row';
import { groupEvents } from './group';
import type { LiwaEvent } from './types';
import ev from './events.module.css';

/** "Get Return to Liwa news": the region's opt-in news (REGION_MARKETING), off until the visitor turns it on. */
export function RegionNewsCard({ regionId, regionName }: { regionId: string; regionName: string }) {
  const t = useT(eventsCopy);
  return (
    <section className={`${u.card} ${u.cardPad} ${ev.newsCard}`} aria-labelledby="region-news-title">
      <div className={ev.newsHead}>
        <h2 id="region-news-title" className={u.h3}>
          {t('news.title')}
        </h2>
        <p className={`${u.small} ${u.muted}`}>{t('news.body')}</p>
      </div>
      <NewsSwitches sender={{ kind: 'REGION', regionId, name: regionName }} source="customer-web/events" />
    </section>
  );
}

export function EventsPage() {
  const t = useT(eventsCopy);
  const td = useT(discoveryCopy);
  const { locale } = useLocale();
  const { region, byBusiness, byBranch, error: regionError } = useLocationIndex();
  const now = useMinuteClock();
  const list = usePaged<LiwaEvent>(region ? `/events?regionId=${region.id}&limit=20` : null);
  const groups = now === null ? [] : groupEvents(list.items, now);
  const loading = list.loading || (!region && !regionError) || now === null;
  const error = regionError ?? list.error;
  const regionName = region ? localName(region.name, locale) : '';

  const heading = (g: (typeof groups)[number]) => (g.kind === 'month' && g.monthOf ? monthYear(g.monthOf, locale) : g.kind === 'month' ? '' : t(`groups.${g.kind}`));

  return (
    <div className={ev.page}>
      <BackLink href="/" label={td('back.explore')} />
      <header className={ev.head}>
        <h1 className={u.display}>{t('title')}</h1>
        {locale === 'en' && (
          <span className={`${u.arabic} ${ev.arabicTitle}`} lang="ar">
            {t('titleAr')}
          </span>
        )}
        <p className={u.muted}>{t('intro')}</p>
      </header>
      <LiveSegments active="events" />

      {loading ? (
        <Skeletons heights={[84, 84, 84]} label={t('loading')} radius={20} />
      ) : error ? (
        <ErrorNote error={error} title={t('error')} onRetry={list.reload} />
      ) : groups.length === 0 ? (
        <div className={ev.empty}>
          <span className={ev.emptyIcon} aria-hidden="true">
            <IconCalendar size={26} />
          </span>
          <h2 className={u.h2}>{t('empty.title')}</h2>
          <p className={u.muted}>{t('empty.body')}</p>
          <Link className={`${u.btn} ${u.btnSecondary}`} href="/">
            {t('empty.explore')}
          </Link>
        </div>
      ) : (
        <>
          {groups.map((g) => (
            <section key={g.key} className={ev.group} aria-labelledby={`events-${g.key}`}>
              <h2 id={`events-${g.key}`} className={`${u.h3} ${g.kind === 'now' ? ev.nowHeading : ''}`}>
                {g.kind === 'now' && <span className={u.openDot} />}
                {heading(g)}
              </h2>
              <ul className={ev.rows}>
                {g.events.map((e) => (
                  <li key={e.id}>
                    <EventRow event={e} byBusiness={byBusiness} byBranch={byBranch} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {list.moreError && <ErrorNote error={list.moreError} onRetry={list.loadMore} />}
          {list.hasMore && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} onClick={list.loadMore} disabled={list.loadingMore} aria-busy={list.loadingMore || undefined}>
              {list.loadingMore ? t('loadingMore') : t('showMore')}
            </button>
          )}
        </>
      )}

      {!loading && !error && <AskLiwaAbout query={t('askWhatsOn')} className={ev.ask} />}
      {region && <RegionNewsCard regionId={region.id} regionName={regionName} />}
    </div>
  );
}
