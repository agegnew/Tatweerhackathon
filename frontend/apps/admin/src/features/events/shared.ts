'use client';

import type { Business, LiwaEvent } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { formatAed } from '@liwa/utils';
import { adminPath, api } from '@/core/api';
import { useRegionName } from '@/core/region';
import { knownBusinessName } from '@/features/businesses';
import { eventsCopy } from './copy';

export type EventsPage = { data: LiwaEvent[]; page?: { nextCursor: string | null } };

/** There is no GET for one regional event (G9): page through the region's list until the id turns up. */
export async function findRegionalEvent(regionId: string, eventId: string, signal: AbortSignal): Promise<LiwaEvent | null> {
  let cursor: string | undefined;
  for (let i = 0; i < 5; i++) {
    const res = await api.get<EventsPage>(adminPath(regionId, 'events'), { query: { limit: 100, cursor }, signal });
    const hit = res.data.find((e) => e.id === eventId);
    if (hit) return hit;
    if (!res.page?.nextCursor) return null;
    cursor = res.page.nextCursor;
  }
  return null;
}

/** "Free" / "AED 15.00" / '' (no price shown). */
export function usePriceText() {
  const t = useT(eventsCopy);
  const { locale } = useLocale();
  return (priceMinor: number | undefined | null) => (priceMinor === undefined || priceMinor === null ? '' : priceMinor === 0 ? t('free') : formatAed(priceMinor, locale));
}

/** "At Demo Dune Crafts" / the public address / ''. */
export function usePlaceText() {
  const t = useT(eventsCopy);
  const { locale } = useLocale();
  return (e: Pick<LiwaEvent, 'businessId' | 'publicAddress' | 'branchId'>, business?: Pick<Business, 'name'> | null) => {
    if (e.publicAddress) return e.publicAddress;
    const name = business?.name ?? knownBusinessName(e.businessId);
    if (name) return t('atBusiness', { business: pickText(name, locale).text });
    return '';
  };
}

export function useOrganizer() {
  const t = useT(eventsCopy);
  const { locale } = useLocale();
  const regionName = useRegionName();
  return (e: Pick<LiwaEvent, 'businessId' | 'branchId'>, regional: boolean) => {
    if (regional) return t('organizedByRegion', { region: regionName });
    const name = knownBusinessName(e.businessId);
    return name ? t('organizedBy', { name: pickText(name, locale).text }) : '';
  };
}
