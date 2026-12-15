'use client';

// "Offers today" on a store (and "Offers today from {shop}" on an event). Hidden while loading, when the shop runs no
// offer, and when the request fails: offers are extra information and must never break the page around them.
import { useId } from 'react';
import { useT } from '@liwa/i18n';
import type { Page } from '@/core/api';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import type { Product } from '@/features/discovery';
import { offersCopy } from './copy';
import { OfferCard, useVariantNames } from './offer-card';
import type { Offer } from './types';
import o from './offers.module.css';

/** The shop's offers running now (public). `null` skips the call. */
export function useBusinessOffers(businessId: string | null, limit = 20) {
  return useApi<Page<Offer>>(businessId ? `/businesses/${businessId}/offers?limit=${limit}` : null);
}

export function StoreOffers({
  businessId,
  products,
  shopName,
  variant = 'store',
}: {
  businessId: string;
  /** The shop's products when the page already has them (else they are fetched only if an offer is scoped). */
  products?: Product[];
  shopName: string;
  /** store: "Offers today"; organizer: "Offers today from {shop}". */
  variant?: 'store' | 'organizer';
}) {
  const t = useT(offersCopy);
  const id = useId();
  const offers = useBusinessOffers(businessId);
  const list = offers.data?.data ?? [];
  const needProducts = !products && list.some((x) => x.rules.eligibleVariantIds.length > 0);
  const fetched = useApi<Page<Product>>(needProducts ? `/businesses/${businessId}/products?limit=50` : null);
  const variantNames = useVariantNames(products ?? fetched.data?.data);

  if (list.length === 0) return null;
  return (
    <section className={o.section} aria-labelledby={`${id}-offers`}>
      <h2 id={`${id}-offers`} className={variant === 'store' ? u.h2 : u.h3}>
        {variant === 'store' ? t('title') : t('fromShop', { shop: shopName })}
      </h2>
      <ul className={o.row}>
        {list.map((offer) => (
          <li key={offer.id} className={o.rowItem}>
            <OfferCard offer={offer} variantNames={variantNames} shopName={shopName} multiple={list.length > 1} />
          </li>
        ))}
      </ul>
      <p className={u.hint}>{t('hint')}</p>
    </section>
  );
}
