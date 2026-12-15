'use client';

// Offer terms in plain words (biz-engage §11.5): one generator for the list rows, the composer preview and the
// "Promote in Live Liwa" picker, so every screen says the same thing. Never "BOGO", never basis points.
import { useCallback } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import type { CatalogProduct, Offer } from '../shared/api';
import { bpsToPercentText, iso } from '../shared/numbers';
import { offersCopy } from './copy';

type Terms = Pick<Offer, 'kind' | 'rules'>;

export interface OfferWords {
  /** "15% off on Dates pack" / "Buy 2, get 1 free on all products". */
  headline: (o: Terms) => string;
  /** "Min. spend AED 30.00 · 1 per customer · 50 in total". */
  limits: (o: Terms) => string;
  /** "Everyone" / "Passport holders". */
  audience: (o: Terms) => string;
  /** Product name of a variant id, if the catalog knows it. */
  variantName: (variantId: string) => string | null;
}

export function useOfferWords(catalog: readonly CatalogProduct[] | undefined): OfferWords {
  const t = useT(offersCopy);
  const f = useFormat();
  const { locale } = useLocale();

  const variantName = useCallback(
    (variantId: string) => {
      for (const p of catalog ?? []) {
        const v = p.variants.find((x) => x.id === variantId);
        if (v) {
          const product = pickText(p.name, locale).text;
          return v.label && p.variants.length > 1 ? `${product} · ${v.label}` : product;
        }
      }
      return null;
    },
    [catalog, locale],
  );

  const benefit = useCallback(
    (o: Terms) => {
      const r = o.rules;
      if (o.kind === 'BOGO') return t('benefit.BOGO', { buy: r.buyQuantity ?? 1, free: r.freeQuantity ?? 1 });
      if (o.kind === 'BUNDLE') return t('benefit.BUNDLE', { n: r.buyQuantity ?? 2, price: iso(f.money(r.bundlePriceMinor ?? 0)) });
      if (r.percentBps !== undefined) return t('benefit.PERCENT', { p: bpsToPercentText(r.percentBps) });
      return t('benefit.FIXED', { amount: iso(f.money(r.fixedMinor ?? 0)) });
    },
    [t, f],
  );

  const scope = useCallback(
    (o: Terms) => {
      const ids = o.rules.eligibleVariantIds;
      if (!ids.length) return t('onAll');
      if (ids.length === 1) {
        const name = variantName(ids[0]);
        if (name) return t('onOne', { name: iso(name) });
      }
      return t('onMany', { count: ids.length });
    },
    [t, variantName],
  );

  const headline = useCallback((o: Terms) => `${benefit(o)} ${scope(o)}`, [benefit, scope]);

  const limits = useCallback(
    (o: Terms) => {
      const r = o.rules;
      const parts = [
        r.minimumSpendMinor > 0 ? t('minSpend', { amount: iso(f.money(r.minimumSpendMinor)) }) : null,
        t('perCustomer', { count: r.perCustomerLimit }),
        t('total', { count: r.maxRedemptions }),
      ];
      return parts.filter(Boolean).join(' · ');
    },
    [t, f],
  );

  const audience = useCallback(
    (o: Terms) => t(`audience.${o.kind === 'PASSPORT' ? 'PASSPORT_HOLDER' : o.kind === 'RETURNING_CUSTOMER' ? 'RETURNING_CUSTOMER' : o.rules.audience}`),
    [t],
  );

  return { headline, limits, audience, variantName };
}
