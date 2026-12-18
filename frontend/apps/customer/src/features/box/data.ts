'use client';

// Reads shared by the Liwa Box screens: the open box campaigns of the visitor's region, and the shop and product names
// the campaign payload does not carry (backend gap G3), joined from the map locations and the shops' products.
import { useMemo } from 'react';
import { pickText, useLocale, type Locale } from '@liwa/i18n';
import type { Page } from '@/core/api';
import { cleanName } from '@/core/format';
import { businessArabic } from '@/core/photos';
import { useApi } from '@/core/use-api';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { businessName, useCatalog, useLocations, useRegion, type Business, type Location, type Product } from '@/features/discovery/data';
import type { Campaign } from './types';

/** PUBLISHED Liwa Box campaigns of the region (GET /v1/campaigns lists every kind; only BOX ones are boxes). */
export function useBoxCampaigns() {
  const { region, error: regionError } = useRegion();
  const list = useApi<Page<Campaign>>(region ? `/campaigns?regionId=${encodeURIComponent(region.id)}&limit=20` : null);
  const boxes = useMemo(
    () => list.data?.data.filter((c) => c.kind === 'BOX' && c.status === 'PUBLISHED' && c.soldOut !== true),
    [list.data],
  );
  return {
    boxes,
    error: regionError ?? list.error,
    loading: !list.data && !regionError && !list.error,
    reload: list.reload,
  };
}

/** Distinct shops of a campaign, in the order the campaign lists them. */
export function campaignShops(campaign: Pick<Campaign, 'eligibleProducts'>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of campaign.eligibleProducts) {
    if (!seen.has(p.businessId)) {
      seen.add(p.businessId);
      out.push(p.businessId);
    }
  }
  return out;
}

export function localName(value: { en?: string; ar?: string } | string | undefined, locale: Locale): string {
  const picked = pickText(value, locale);
  return picked.lang === 'en' ? cleanName(picked.text) : picked.text;
}

/**
 * The demo campaign's pickup texts come from the server in English only. Known ones are shown in Arabic (and the English
 * desk name without its demo prefix); anything else is shown as sent.
 */
const KNOWN_PICKUP_TEXT: Record<string, { en: string; ar: string }> = {
  'Demo community collection desk': { en: 'Community collection desk', ar: 'مكتب الاستلام المجتمعي' },
  'Simulated pickup; no real booking or delivery.': { en: 'Simulated pickup; no real booking or delivery.', ar: 'استلام تجريبي؛ لا حجز ولا توصيل فعلي.' },
};

export function pickupText(text: string | undefined | null, locale: Locale): string {
  if (!text) return '';
  const known = KNOWN_PICKUP_TEXT[text.trim()];
  return known ? known[locale === 'ar' ? 'ar' : 'en'] : text;
}

/** A shop's name in the reader's language (the English name without the demo prefix, or the Arabic name). */
export function shopLabel(b: Business | undefined, locale: Locale): string {
  if (!b) return '';
  if (locale === 'ar') {
    const ar = typeof b.name === 'object' && b.name.ar ? b.name.ar : businessArabic(b);
    if (ar) return ar;
  }
  return businessName(b);
}

export interface BoxNames {
  locations: Map<string, Location>;
  shop: (businessId: string) => string;
  /** The other-language name under the shop name (Arabic in English, as Nati's storefront does). */
  shopSecondary: (businessId: string) => string;
  /** Product name for a variant (falls back to the variant label). */
  product: (variantId: string, fallback: string) => string;
  loading: boolean;
}

export function useBoxNames(withProducts: boolean): BoxNames {
  const { locale } = useLocale();
  const { locations, loading } = useLocations();
  const catalog = useCatalog(withProducts ? locations : undefined);
  return useMemo(() => {
    const byBusiness = new Map((locations ?? []).map((l) => [l.business.id, l]));
    const byVariant = new Map<string, Product>();
    for (const products of catalog?.values() ?? []) for (const p of products) for (const v of p.variants) byVariant.set(v.id, p);
    return {
      locations: byBusiness,
      shop: (id) => shopLabel(byBusiness.get(id)?.business, locale),
      shopSecondary: (id) => (locale === 'en' ? businessArabic(byBusiness.get(id)?.business) : ''),
      product: (variantId, fallback) => {
        const p = byVariant.get(variantId);
        return p ? localName(p.name, locale) : cleanName(fallback);
      },
      loading,
    };
  }, [locations, catalog, locale, loading]);
}
