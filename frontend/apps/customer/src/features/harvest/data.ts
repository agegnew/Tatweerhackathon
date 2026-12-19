'use client';

import { useEffect, useState } from 'react';
import type { Page } from '@/core/api';
import { useSession } from '@/core/session';
import { useApi } from '@/core/use-api';
import { CARE_STEPS, localized, type Award, type CareStep, type SeasonBooking, type SeasonKind, type SeasonOffer } from './types';

/** Bumped after a booking or a cancel, so every list on screen reloads once. */
const BOOKINGS_EVENT = 'liwa:season-bookings';
export function bookingsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(BOOKINGS_EVENT));
}

function useBookingsVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const on = () => setV((n) => n + 1);
    window.addEventListener(BOOKINGS_EVENT, on);
    return () => window.removeEventListener(BOOKINGS_EVENT, on);
  }, []);
  return v;
}

export function useShopOffers(businessId: string) {
  const v = useBookingsVersion();
  return useApi<Page<SeasonOffer>>(`/businesses/${businessId}/season-offers${v ? `?v=${v}` : ''}`);
}

export function useOpenOffers(kind?: SeasonKind) {
  const v = useBookingsVersion();
  const q = new URLSearchParams({ limit: '50', ...(kind ? { kind } : {}), ...(v ? { v: String(v) } : {}) });
  return useApi<Page<SeasonOffer>>(`/season-offers?${q.toString()}`);
}

export function useShopAwards(businessId: string) {
  return useApi<Page<Award>>(`/businesses/${businessId}/awards`);
}

export function useAwards() {
  return useApi<Page<Award>>('/awards?limit=50');
}

export function useMyBookings() {
  const { me } = useSession();
  const v = useBookingsVersion();
  return useApi<Page<SeasonBooking>>(me ? `/me/season-bookings${v ? `?v=${v}` : ''}` : null);
}

/** "1st" … in English; Arabic uses the bare number inside "المركز {n}". */
export function ordinal(n: number, locale: 'en' | 'ar'): string {
  if (locale === 'ar') return n.toLocaleString('ar-AE');
  const mod100 = n % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${suffix}`;
}

export function awardCategory(a: Award, locale: 'en' | 'ar'): string {
  return localized(a.category, locale);
}

export function activeBooking(b: SeasonBooking): boolean {
  return b.status !== 'CANCELLED' && b.status !== 'DECLINED' && b.status !== 'DELIVERED';
}

/** The Tanbeet season of a kit: pollination in the offer's window, then the home palm's year up to July in Liwa. */
export function careDates(offer: SeasonOffer): Record<CareStep, { start: string; end?: string }> {
  const y = Number(offer.windowStart.slice(0, 4));
  const day = (m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const plus = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return {
    POLLINATE: { start: offer.windowStart, end: offer.windowEnd },
    CHECK_SET: { start: plus(offer.windowEnd, 14) },
    THIN: { start: day(4, 15) },
    BAG: { start: day(5, 15) },
    HARVEST: { start: day(6, 20), end: day(7, 20) },
    ENTER: { start: day(7, 15) },
  };
}

/** The step to do next (first not done), or null when the year is complete. */
export function nextCareStep(done: CareStep[]): CareStep | null {
  return CARE_STEPS.find((s) => !done.includes(s)) ?? null;
}
