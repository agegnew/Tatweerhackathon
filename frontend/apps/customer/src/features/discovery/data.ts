'use client';

import { useMemo } from 'react';
import type { Page } from '@/core/api';
import { initial, text, type LocalizedText, type OpeningHours } from '@/core/format';
import { useApi } from '@/core/use-api';
import type { MapPin } from './liwa-map';

export interface Region {
  id: string;
  name: LocalizedText;
  passportProgramId: string | null;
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
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  kind: string;
  publicAddress: string;
  coordinates: { latitude: number; longitude: number };
  hours: OpeningHours[];
}

export interface Variant {
  id: string;
  label: string;
  priceMinor: number;
  currency: string;
  unit: string;
  active: boolean;
  availableQuantity: number | null;
}

export interface Product {
  id: string;
  businessId: string;
  name: LocalizedText;
  description?: LocalizedText;
  status: string;
  variants: Variant[];
}

export interface Location {
  business: Business;
  branch: Branch;
}

/** The demo has one region (Al Dhafra); the first one returned is the visitor's region. */
export function useRegion() {
  const regions = useApi<Page<Region>>('/regions');
  return { region: regions.data?.data[0], error: regions.error, loading: regions.loading };
}

/** Every verified business with a pin on the map, one entry per branch. */
export function useLocations() {
  const { region, error: regionError } = useRegion();
  const locations = useApi<Page<Location>>(region ? `/map/locations?regionId=${region.id}` : null);
  return {
    region,
    locations: locations.data?.data,
    error: regionError ?? locations.error,
    loading: !locations.data && !regionError && !locations.error,
  };
}

export function businessName(b: Business | undefined): string {
  return text(b?.name).trim();
}

export function lowestPrice(products: Product[] | undefined): number | undefined {
  const prices = products?.flatMap((p) => p.variants.filter((v) => v.active).map((v) => v.priceMinor)) ?? [];
  return prices.length ? Math.min(...prices) : undefined;
}

export function usePins(locations: Location[] | undefined, meta: (l: Location) => string): MapPin[] {
  return useMemo(
    () =>
      (locations ?? []).map((l) => ({
        id: l.business.id,
        lat: l.branch.coordinates.latitude,
        lng: l.branch.coordinates.longitude,
        title: businessName(l.business),
        meta: meta(l),
        href: `/businesses/${l.business.id}`,
        letter: initial(businessName(l.business)),
      })),
    // `meta` is a formatter; the pins only need to change with the data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locations],
  );
}
