'use client';

// The region's activity (admin-ops §3.3 block 4): the latest audit entries as plain sentences, with the reason in
// quotes, a relative time and the order reference when there is one. "You" for the signed-in person, staff by name
// (the API names only staff); anyone else is "Someone".
import type { ReactNode } from 'react';
import type { AuditEvent } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { EmptyState, ErrorState, SkeletonRows } from '@liwa/ui';
import { IconBuilding, IconCalendar, IconClock, IconFlag, IconMail, IconTrophy, IconUsers, IconWallet } from '@liwa/ui/icons';
import { useRegion } from '@/core/region';
import { useSession } from '@/core/session';
import { AgeText, LoadMore } from '@/core/ui/bits';
import { activityCopy } from './copy';
import { actionPhrase, areaOf } from './phrases';
import { useAuditFeed } from './use-audit';
import s from './activity.module.css';

function areaIcon(entry: AuditEvent): ReactNode {
  switch (areaOf(entry)) {
    case 'business':
      return <IconBuilding size={18} />;
    case 'moderation':
      return <IconFlag size={18} />;
    case 'help':
      return <IconMail size={18} />;
    case 'event':
      return <IconCalendar size={18} />;
    case 'challenge':
      return <IconTrophy size={18} />;
    case 'money':
      return <IconWallet size={18} />;
    case 'stamp':
      return <IconUsers size={18} />;
    default:
      return <IconClock size={18} />;
  }
}

export function ActivityItem({ entry }: { entry: AuditEvent }) {
  const t = useT(activityCopy);
  const { locale } = useLocale();
  const { me } = useSession();
  const actor = entry.actorId ? (entry.actorId === me?.id ? t('you') : (entry.actorName ?? t('someone'))) : null;
  return (
    <li className={s.item}>
      <span className={s.icon} aria-hidden="true">
        {areaIcon(entry)}
      </span>
      <span className={s.text}>
        <span className={s.phrase}>{actionPhrase(entry, locale)}</span>
        {entry.reason && (
          <span className={s.reason} dir="auto">
            “{entry.reason}”
          </span>
        )}
        <span className={s.meta}>
          <AgeText value={entry.occurredAt} />
          {actor && <span>{t('by', { actor })}</span>}
          {entry.orderReference && (
            <span>
              {t('reference', { ref: '' })}
              <bdi dir="ltr">{entry.orderReference}</bdi>
            </span>
          )}
        </span>
      </span>
    </li>
  );
}

/** Overview block (needs region.audit.read; renders nothing without it). Anchor: #activity. */
export function ActivityFeed({ limit = 20 }: { limit?: number }) {
  const t = useT(activityCopy);
  const { can } = useRegion();
  const feed = useAuditFeed(limit);
  if (!can('region.audit.read')) return null;
  return (
    <section className={s.section} aria-labelledby="activity">
      <div className={s.head}>
        <h2 id="activity" className={s.title}>
          {t('title')}
        </h2>
        <p className={s.sub}>{t('subtitle')}</p>
      </div>
      {feed.loading ? (
        <SkeletonRows count={4} height={64} />
      ) : feed.error !== undefined && !feed.data ? (
        <ErrorState error={feed.error} onRetry={feed.reload} />
      ) : !feed.data || feed.data.length === 0 ? (
        <EmptyState icon={<IconClock size={24} />} title={t('empty')} />
      ) : (
        <>
          <ul className={s.feed}>
            {feed.data.map((e) => (
              <ActivityItem key={e.id} entry={e} />
            ))}
          </ul>
          <LoadMore hasMore={Boolean(feed.nextCursor)} loading={feed.loadingMore} error={feed.moreError} onLoad={feed.loadMore} />
        </>
      )}
    </section>
  );
}

/** History card for one entity (verification, business, report, help request). */
export function HistoryList({ entries, loading, error, onRetry }: { entries: AuditEvent[] | undefined; loading: boolean; error: unknown; onRetry: () => void }) {
  const t = useT(activityCopy);
  const { can } = useRegion();
  if (!can('region.audit.read')) return null;
  if (loading) return <SkeletonRows count={2} height={56} />;
  if (error !== undefined && !entries) return <ErrorState error={error} onRetry={onRetry} />;
  if (!entries || entries.length === 0) return <p className={s.sub}>{t('historyEmpty')}</p>;
  return (
    <ul className={s.feed} style={{ boxShadow: 'none', padding: 0 }}>
      {entries.map((e) => (
        <ActivityItem key={e.id} entry={e} />
      ))}
    </ul>
  );
}
