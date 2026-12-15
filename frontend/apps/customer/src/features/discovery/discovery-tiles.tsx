'use client';

// The two Explore entry tiles under "Plan my day": Live Liwa (the newest post) and Return to Liwa (the next event).
// Always shown, so both pages are found even when empty; a failed or slow read only falls back to a generic line.
// They fetch after the region is known, so they never hold up the map. Types only from live/events (no runtime cycle).
import Link from 'next/link';
import { useLocale, useT } from '@liwa/i18n';
import type { Page } from '@/core/api';
import { photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconCalendar, IconChevronRight, IconMegaphone } from '@/core/ui/icons';
import { useApi } from '@/core/use-api';
import type { LiwaEvent } from '@/features/events';
import type { Post } from '@/features/live';
import { discoveryCopy } from './copy';
import { localName, type Location } from './data';
import { weekdayDate } from './dates';
import x from './explore.module.css';

export function DiscoveryTiles({ regionId, locations }: { regionId: string | undefined; locations: Location[] | undefined }) {
  const t = useT(discoveryCopy);
  const { locale } = useLocale();
  const feed = useApi<Page<Post>>(regionId ? `/feed?regionId=${regionId}&limit=1` : null);
  const events = useApi<Page<LiwaEvent>>(regionId ? `/events?regionId=${regionId}&limit=1` : null);

  const post = feed.data?.data[0];
  const shop = post ? (locations?.find((l) => l.business.id === post.businessId)?.business.name ?? post.business?.name) : undefined;
  const liveLine = !feed.data
    ? t('tiles.liveGeneric')
    : post
      ? shop
        ? t('tiles.liveLine', { shop: localName(shop, locale), title: localName(post.title, locale) })
        : localName(post.title, locale)
      : t('tiles.liveEmpty');

  const next = events.data?.data[0];
  const eventsLine = !events.data
    ? t('tiles.eventsGeneric')
    : next
      ? t('tiles.eventsLine', { date: weekdayDate(next.startsAt, locale), title: localName(next.title, locale) })
      : t('tiles.eventsEmpty');

  return (
    <nav className={x.tiles} aria-label={t('tiles.label')}>
      <Link href="/feed" className={x.tile}>
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative background photo */}
        <img src={photoUrl('weaving', 'sm')} alt="" className={x.tilePhoto} />
        <span className={x.tileTitle}>
          <IconMegaphone size={16} />
          {t('tiles.liveTitle')}
        </span>
        <span className={x.tileLine}>{liveLine}</span>
        <IconChevronRight size={16} className={`${ICON_FLIP_RTL} ${x.tileGo}`} />
      </Link>
      <Link href="/events" className={x.tile}>
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative background photo */}
        <img src={photoUrl('camel', 'sm')} alt="" className={x.tilePhoto} />
        <span className={x.tileTitle}>
          <IconCalendar size={16} />
          {t('tiles.eventsTitle')}
        </span>
        <span className={x.tileLine}>{eventsLine}</span>
        <IconChevronRight size={16} className={`${ICON_FLIP_RTL} ${x.tileGo}`} />
      </Link>
    </nav>
  );
}
