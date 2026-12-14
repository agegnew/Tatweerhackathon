'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, type Page } from '@/core/api';
import { cleanName, text, type LocalizedText, type OpeningHours } from '@/core/format';
import { businessPhoto, photoUrl } from '@/core/photos';
import { useApi } from '@/core/use-api';
import type { MapPlace } from '@/features/map';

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
  isOpenNow?: boolean;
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

/** The business name as visitors read it (without the demo prefix). */
export function businessName(b: Business | undefined): string {
  return cleanName(text(b?.name));
}

export function productName(p: Product | undefined): string {
  return cleanName(text(p?.name));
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
    photo: photoUrl(businessPhoto(l.business), 'sm'),
    ...extra,
  };
}

/** Google Maps directions to a place: Liwa visitors already know it, and it works offline once loaded. */
export function directionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}
