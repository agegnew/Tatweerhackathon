'use client';

// One event as a full-width tappable row: a date block (UAE date), the title, the time range and the place, the price
// only when the organizer supplied one, and who organizes it. The whole row opens the event.
import Link from 'next/link';
import { LocalizedText, useFormat, useLocale, useT } from '@liwa/i18n';
import { ICON_FLIP_RTL, IconChevronRight } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { dayParts, discoveryCopy, fullDate, localName, timeRange, type Location } from '@/features/discovery';
import { eventsCopy } from './copy';
import type { LiwaEvent } from './types';
import ev from './events.module.css';

/** Where an event happens, from the event itself or the pin of its branch (branch-only events carry no address). */
export function eventPlace(e: LiwaEvent, byBranch: ReadonlyMap<string, Location>): { address?: string; coordinates?: { latitude: number; longitude: number } } {
  if (e.coordinates) return { address: e.publicAddress, coordinates: e.coordinates };
  const pin = e.branchId ? byBranch.get(e.branchId) : undefined;
  if (pin) return { address: e.publicAddress ?? pin.branch.publicAddress, coordinates: pin.branch.coordinates };
  return { address: e.publicAddress };
}

export function EventRow({ event, byBusiness, byBranch }: { event: LiwaEvent; byBusiness: ReadonlyMap<string, Location>; byBranch: ReadonlyMap<string, Location> }) {
  const t = useT(eventsCopy);
  const td = useT(discoveryCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const parts = dayParts(event.startsAt, locale);
  const organizer = event.businessId ? byBusiness.get(event.businessId)?.business : undefined;
  const organizerName = event.businessId ? (organizer ? localName(organizer.name, locale) : td('aLiwaBusiness')) : t('community');
  const place = eventPlace(event, byBranch).address;
  const price = event.priceMinor === undefined ? '' : event.priceMinor === 0 ? t('free') : f.money(event.priceMinor);

  return (
    <Link href={`/events/${event.id}`} className={ev.row}>
      <span className={ev.dateBlock} aria-hidden="true">
        <span className={ev.dateWeekday}>{parts.weekday}</span>
        <span className={ev.dateDay}>{parts.day}</span>
        <span className={ev.dateMonth}>{parts.month}</span>
      </span>
      <span className={ev.rowText}>
        <span className={u.srOnly}>{fullDate(event.startsAt, locale)}</span>
        <LocalizedText value={event.title} className={ev.rowTitle} />
        <span className={ev.rowMeta}>
          <span className={u.tabular}>{timeRange(event.startsAt, event.endsAt, locale)}</span>
          {place && <span className={ev.rowPlace}>{place}</span>}
        </span>
        <span className={ev.rowTags}>
          {price && <span className={`${u.pill} ${event.priceMinor === 0 ? u.pillGreen : ''}`}>{price}</span>}
          <span className={ev.organizer}>{organizerName}</span>
        </span>
      </span>
      <IconChevronRight size={18} className={`${ICON_FLIP_RTL} ${ev.rowChevron}`} />
    </Link>
  );
}
