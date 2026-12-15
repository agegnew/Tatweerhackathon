'use client';

import { useEffect, useMemo, useState } from 'react';
import { pickText, type Locale } from '@liwa/i18n';
import { api, type Page } from '@/core/api';
import { cleanName, text, type LocalizedText, type OpeningHours } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl } from '@/core/photos';
import { useApi } from '@/core/use-api';
import type { MapPlace } from '@/features/map';

export interface Region {
  id: string;
  name: LocalizedText;
  passportProgramId: string | null;
}

/** Approved merchant media as public reads return it (`url` is absolute: use it as `src` as-is). */
export interface PublicMedia {
  id: string;
  kind: 'IMAGE' | 'VIDEO';
  url: string;
  altText?: LocalizedText | null;
  durationSeconds?: number;
  /** In the contract, never sent today (videos have no poster). */
  thumbnailUrl?: string;
}

export interface PublicContact {
  phone?: string;
  email?: string;
  website?: string;
}

export interface Business {
  id: string;
  slug: string;
  name: LocalizedText;
  category: string;
  status: string;
  description?: LocalizedText;
  ratingAverage: number | null;
  ratingCount: number;
  regionId?: string;
  publicContact?: PublicContact;
  /** Map locations (and the business read, once the backend sends them) carry the approved logo and cover. */
  logo?: PublicMedia | null;
  cover?: PublicMedia | null;
  isDemo?: boolean;
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  kind: string;
  publicAddress: string;
  coordinates: { latitude: number; longitude: number };
  hours: OpeningHours[];
  /** `/branches` sends a boolean; `/map/locations` sends `true` or omits it. Only `true` means open (see `isOpen`). */
  isOpenNow?: boolean;
  timezone?: string;
  status?: string;
  validFrom?: string;
  validUntil?: string;
}

export interface Variant {
  id: string;
  label: string;
  priceMinor: number;
  currency: string;
  unit: string;
  active: boolean;
  availableQuantity: number | null;
  productId?: string;
  /** Free-form merchant details (at most 50 keys). Only string and number values are ever shown. */
  attributes?: Record<string, unknown>;
}

export interface Product {
  id: string;
  businessId: string;
  name: LocalizedText;
  description?: LocalizedText;
  status: string;
  variants: Variant[];
  category?: string;
  attributes?: Record<string, unknown>;
  /** Approved media only (public reads drop anything else). */
  media?: PublicMedia[];
}

export interface Location {
  business: Business;
  branch: Branch;
  categories?: string[];
  activeOfferCount?: number;
  eligibleChallengeIds?: string[];
}

/** The demo has one region (Al Dhafra); the first one returned is the visitor's region. */
export function useRegion() {
  const regions = useApi<Page<Region>>('/regions');
  return { region: regions.data?.data[0], error: regions.error, loading: regions.loading };
}

/** Every verified business with a pin on the map, one entry per branch. */
export function useLocations() {
  const { region, error: regionError } = useRegion();
  // limit=100: the API default is 20, so a busy region would silently lose pins.
  const locations = useApi<Page<Location>>(region ? `/map/locations?regionId=${region.id}&limit=100` : null);
  return {
    region,
    locations: locations.data?.data,
    error: regionError ?? locations.error,
    loading: !locations.data && !regionError && !locations.error,
  };
}

/** Lookup tables over the one map-locations call: business id → its first pin, branch id → its pin. */
export function useLocationIndex() {
  const { region, locations, error, loading } = useLocations();
  const index = useMemo(() => {
    const byBusiness = new Map<string, Location>();
    const byBranch = new Map<string, Location>();
    for (const l of locations ?? []) {
      if (!byBusiness.has(l.business.id)) byBusiness.set(l.business.id, l);
      byBranch.set(l.branch.id, l);
    }
    return { byBusiness, byBranch };
  }, [locations]);
  return { region, locations, byBusiness: index.byBusiness, byBranch: index.byBranch, error, loading };
}

/**
 * Open right now. `/map/locations` sends `isOpenNow: true` when open and omits it when closed, so anything but an
 * explicit `true` reads as closed (a missing value is never shown as open).
 */
export function isOpen(branch: Pick<Branch, 'isOpenNow'> | null | undefined): boolean {
  return branch?.isOpenNow === true;
}

/** API content `{ en, ar }` in the reader's language, without the seed's "Demo " prefix. */
export function localName(value: LocalizedText | string | null | undefined, locale: Locale): string {
  return cleanName(pickText(value ?? undefined, locale).text);
}

/**
 * The business name as visitors read it (without the demo prefix), in their language: Arabic uses the shop's Arabic
 * name, or the known Arabic name of a demo shop, before falling back to English. Without a locale: English (stored
 * cart lines and search keys).
 */
export function businessName(b: Business | undefined, locale: Locale = 'en'): string {
  if (locale === 'ar') {
    const ar = businessArabic(b);
    if (ar) return cleanName(ar);
  }
  return cleanName(text(b?.name));
}

export function productName(p: Product | undefined, locale: Locale = 'en'): string {
  return locale === 'ar' ? localName(p?.name, 'ar') || cleanName(text(p?.name)) : cleanName(text(p?.name));
}

export function lowestPrice(products: Product[] | undefined): number | undefined {
  const prices = products?.flatMap((p) => p.variants.filter((v) => v.active).map((v) => v.priceMinor)) ?? [];
  return prices.length ? Math.min(...prices) : undefined;
}

/** One entry per business (a business can have several branches). */
export function uniqueBusinesses(locations: Location[] | undefined): Location[] {
  const seen = new Set<string>();
  return (locations ?? []).filter((l) => !seen.has(l.business.id) && seen.add(l.business.id));
}

/** Products of every business on the map, fetched together, so the list can search and filter by what is sold. */
export function useCatalog(locations: Location[] | undefined): Map<string, Product[]> | undefined {
  const ids = useMemo(() => uniqueBusinesses(locations).map((l) => l.business.id), [locations]);
  const key = ids.join(',');
  const [catalog, setCatalog] = useState<{ key: string; map: Map<string, Product[]> }>();

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.all(
      key.split(',').map((id) =>
        api
          .get<Page<Product>>(`/businesses/${id}/products?limit=50`, { signal: controller.signal })
          .then((res) => [id, res.data] as const)
          .catch(() => [id, [] as Product[]] as const),
      ),
    ).then((entries) => {
      if (!controller.signal.aborted) setCatalog({ key, map: new Map(entries) });
    });
    return () => controller.abort();
  }, [key]);

  return catalog?.key === key ? catalog.map : undefined;
}

export function toPlace(l: Location, extra: Partial<MapPlace> = {}): MapPlace {
  return {
    id: l.business.id,
    lng: l.branch.coordinates.longitude,
    lat: l.branch.coordinates.latitude,
    title: businessName(l.business),
    photo: l.business.logo?.kind === 'IMAGE' ? l.business.logo.url : photoUrl(businessPhoto(l.business), 'sm'),
    ...extra,
  };
}

/** Google Maps directions to a place: Liwa visitors already know it, and it works offline once loaded. */
export function directionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}
