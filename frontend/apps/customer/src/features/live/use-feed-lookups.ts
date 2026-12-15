'use client';

// Per-card details of Live Liwa posts, fetched once per id for the whole list (never per render):
//   - merchant: the map-locations index (passed in), else the post's own `business`, else GET /businesses/{id};
//   - linked product: GET /products/{id} (404 → the product row is left out);
//   - linked offer: GET /businesses/{id}/offers?limit=100 once per business, plus that shop's products to name what
//     the offer covers. A missing offer shows "Ask at the stall" instead of terms.
// `undefined` in a map means "still loading"; `null` means "not available".
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Page } from '@/core/api';
import type { Business, Location, Product } from '@/features/discovery';
import type { Offer } from '@/features/offers';
import type { Post } from './types';

export interface FeedLookups {
  products: ReadonlyMap<string, Product | null>;
  offers: ReadonlyMap<string, Offer[] | null>;
  catalogs: ReadonlyMap<string, Product[] | null>;
  businesses: ReadonlyMap<string, Business | null>;
}

const uniq = (values: (string | undefined)[]) => [...new Set(values.filter((v): v is string => Boolean(v)))].sort().join(',');

function useFetchEach<T>(key: string, path: (id: string) => string, pick: (body: unknown) => T): ReadonlyMap<string, T | null> {
  const [map, setMap] = useState<Map<string, T | null>>(() => new Map());
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!key) return;
    for (const id of key.split(',')) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      api
        .get<unknown>(path(id))
        .then((body) => setMap((m) => new Map(m).set(id, pick(body))))
        .catch(() => setMap((m) => new Map(m).set(id, null)));
    }
    // `path` and `pick` are stable module-level functions at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return map;
}

const productPath = (id: string) => `/products/${id}`;
const offersPath = (id: string) => `/businesses/${id}/offers?limit=100`;
const catalogPath = (id: string) => `/businesses/${id}/products?limit=50`;
const businessPath = (id: string) => `/businesses/${id}`;
const pickData = <T,>(body: unknown) => (body as { data: T }).data;
const pickPage = <T,>(body: unknown) => (body as Page<T>).data;

export function useFeedLookups(posts: Post[], known: ReadonlyMap<string, Location>, locationsReady: boolean): FeedLookups {
  const productKey = useMemo(() => uniq(posts.map((p) => p.productId)), [posts]);
  const offerKey = useMemo(() => uniq(posts.filter((p) => p.offerId).map((p) => p.businessId)), [posts]);
  const businessKey = useMemo(
    () => (locationsReady ? uniq(posts.filter((p) => !p.business && !known.has(p.businessId)).map((p) => p.businessId)) : ''),
    [posts, known, locationsReady],
  );
  const products = useFetchEach<Product>(productKey, productPath, pickData<Product>);
  const offers = useFetchEach<Offer[]>(offerKey, offersPath, pickPage<Offer>);
  const catalogs = useFetchEach<Product[]>(offerKey, catalogPath, pickPage<Product>);
  const businesses = useFetchEach<Business>(businessKey, businessPath, pickData<Business>);
  return { products, offers, catalogs, businesses };
}
