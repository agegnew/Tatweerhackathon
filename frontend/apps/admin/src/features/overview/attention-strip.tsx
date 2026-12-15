'use client';

// "Needs attention" (admin-ops §3.3 block 2): up to four tiles, one per queue the grant can work on. Each loads on its
// own; a zero renders the calm "All clear" tile; a failed tile shows "—" with a retry, without breaking the page.
// Exported for the Impact page (admin-programs embeds it above its cards).
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { LiwaEvent, ModerationReport, SupportCase, Verification } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { IconButton, Skeleton } from '@liwa/ui';
import { IconCheck, IconChevronRight, IconRefresh, ICON_FLIP_RTL } from '@liwa/ui/icons';
import { adminPath, api } from '@/core/api';
import { useWhen } from '@/core/format';
import { useRegion } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { useQuery } from '@/core/use-query';
import { overviewCopy } from './copy';

type Page<T> = { data: T[]; page?: { nextCursor: string | null } };
interface TileData {
  count: number;
  oldest?: string;
}

function oldestOf(dates: Array<string | undefined>): string | undefined {
  return dates.filter((d): d is string => Boolean(d)).sort()[0];
}

export function AttentionStrip({ title = true }: { title?: boolean }) {
  const t = useT(overviewCopy);
  const { regionId, can } = useRegion();
  const tiles: ReactNode[] = [];

  if (can('region.businesses.verify'))
    tiles.push(
      <Tile
        key="verify"
        id={`verify:${regionId}`}
        label="tiles.verify"
        href={`/${regionId}/verifications`}
        load={async (signal) => {
          const res = await api.get<Page<Verification>>(adminPath(regionId, 'verifications'), { query: { limit: 100 }, signal });
          return { count: res.data.length, oldest: oldestOf(res.data.map((v) => v.submittedAt)) };
        }}
      />,
    );
  if (can('region.content.moderate'))
    tiles.push(
      <Tile
        key="reports"
        id={`reports:${regionId}`}
        label="tiles.reports"
        href={`/${regionId}/moderation?tab=reports`}
        load={async (signal) => {
          const res = await api.get<Page<ModerationReport>>(adminPath(regionId, 'moderation'), { query: { limit: 100 }, signal });
          return { count: res.data.length, oldest: oldestOf(res.data.map((r) => r.createdAt)) };
        }}
      />,
    );
  if (can('region.support.read'))
    tiles.push(
      <Tile
        key="help"
        id={`help:${regionId}`}
        label="tiles.help"
        href={`/${regionId}/moderation?tab=help`}
        load={async (signal) => {
          const res = await api.get<Page<SupportCase>>(adminPath(regionId, 'support-cases'), { query: { limit: 100 }, signal });
          return { count: res.data.filter((c) => c.status !== 'RESOLVED' && c.status !== 'CLOSED').length };
        }}
      />,
    );
  if (can('region.events.manage'))
    tiles.push(
      <Tile
        key="drafts"
        id={`drafts:${regionId}`}
        label="tiles.drafts"
        href={`/${regionId}/events`}
        load={async (signal) => {
          const res = await api.get<Page<LiwaEvent>>(adminPath(regionId, 'events'), { query: { limit: 100 }, signal });
          return { count: res.data.filter((e) => e.status === 'DRAFT').length };
        }}
      />,
    );

  if (tiles.length === 0) return null;
  return (
    <section className={u.stack} aria-labelledby={title ? 'attention-title' : undefined}>
      {title && (
        <h2 id="attention-title" className={u.h2}>
          {t('attention')}
        </h2>
      )}
      <div className={u.tiles}>{tiles}</div>
    </section>
  );
}

function Tile({
  id,
  label,
  href,
  load,
}: {
  id: string;
  label: 'tiles.verify' | 'tiles.reports' | 'tiles.help' | 'tiles.drafts';
  href: string;
  load: (signal: AbortSignal) => Promise<TileData>;
}) {
  const t = useT(overviewCopy);
  const w = useWhen();
  const q = useQuery<TileData>(`tile:${id}`, load, { fresh: true });

  if (q.loading)
    return (
      <div className={u.tile} aria-busy="true">
        <Skeleton width={48} height={34} radius={10} />
        <Skeleton width="80%" height={14} />
      </div>
    );
  if (!q.data)
    return (
      <div className={u.tile}>
        <span className={u.tileCount} aria-hidden="true">
          {t('unavailable')}
        </span>
        <span className={u.tileLabel}>{t(label, { count: 2 })}</span>
        <span>
          <IconButton label={t('retry')} size="s" onClick={q.reload}>
            <IconRefresh size={16} />
          </IconButton>
        </span>
      </div>
    );

  const { count, oldest } = q.data;
  const clear = count === 0;
  const shown = count >= 100 ? '99+' : String(count);
  return (
    <Link href={href} className={`${u.tile} ${clear ? u.tileClear : ''}`}>
      <span className={u.tileCount}>{shown}</span>
      <span className={u.tileLabel}>{t(label, { count })}</span>
      {clear ? (
        <span className={u.tileClearMark}>
          <IconCheck size={14} />
          {t('allClear')}
        </span>
      ) : oldest ? (
        <span className={u.tileSub}>{t('oldest', { age: w.relative(oldest) })}</span>
      ) : null}
      <span className={u.tileArrow} aria-hidden="true">
        <IconChevronRight size={18} className={ICON_FLIP_RTL} />
      </span>
    </Link>
  );
}
