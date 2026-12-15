'use client';

// One offer as a card: the merchant's title, the benefit worded from the rules, the small print and the end date.
// No button: the shop applies the offer when the visitor pays (the server decides; no "new price" is ever computed).
import { useCallback, useMemo } from 'react';
import { LocalizedText, useFormat, useLocale, useT } from '@liwa/i18n';
import { IconTag } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { localName, weekdayDate, type Product } from '@/features/discovery';
import { offersCopy } from './copy';
import { offerBenefit, offerConditions, scopeNames } from './summary';
import type { Offer } from './types';
import o from './offers.module.css';

export interface OfferTextContext {
  /** Variant id → product name, to say what the offer applies to. */
  variantNames?: ReadonlyMap<string, string>;
  /** For "For people who follow {shop}". */
  shopName?: string;
  /** The shop runs more than one offer (then "Can't be combined" matters). */
  multiple?: boolean;
}

export interface OfferText {
  /** "10% off Roasted coffee"; null when the rules carry no figure (only the merchant's title is shown). */
  benefit: string | null;
  conditions: string[];
  until: string;
}

/** `(offer, context) => { benefit, conditions, until }` in the reader's language. */
export function useOfferText(): (offer: Offer, ctx?: OfferTextContext) => OfferText {
  const t = useT(offersCopy);
  const f = useFormat();
  const { locale } = useLocale();
  return useCallback(
    (offer: Offer, ctx: OfferTextContext = {}) => {
      const parts = offerBenefit(offer);
      let benefit: string | null = null;
      if (parts) {
        const names = ctx.variantNames ? scopeNames(offer, ctx.variantNames) : [];
        const count = offer.rules.eligibleVariantIds.length;
        const items = names.length > 0 && names.length <= 2 ? f.list(names) : t('items', { count: names.length > 2 ? names.length : count });
        benefit = t(parts.key, {
          percent: parts.percent,
          amount: parts.amountMinor === undefined ? undefined : f.money(parts.amountMinor),
          buy: parts.buy,
          free: parts.free,
          items,
        });
      }
      const conditions = offerConditions(offer, Boolean(ctx.multiple)).map((c) =>
        t(c.key, { amount: c.amountMinor === undefined ? undefined : f.money(c.amountMinor), shop: ctx.shopName ?? '' }),
      );
      return { benefit, conditions, until: t('until', { date: weekdayDate(offer.endsAt, locale) }) };
    },
    [t, f, locale],
  );
}

/** Variant id → product name in the reader's language, for offer scopes. */
export function useVariantNames(products: Product[] | undefined): Map<string, string> {
  const { locale } = useLocale();
  return useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products ?? []) for (const v of p.variants) map.set(v.id, localName(p.name, locale));
    return map;
  }, [products, locale]);
}

export function OfferCard({ offer, className, ...ctx }: { offer: Offer; className?: string } & OfferTextContext) {
  const text = useOfferText()(offer, ctx);
  return (
    <article className={`${o.card} ${className ?? ''}`}>
      <span className={o.icon} aria-hidden="true">
        <IconTag size={18} />
      </span>
      <div className={o.body}>
        <LocalizedText value={offer.title} as="h3" className={o.title} />
        {text.benefit && <p className={o.benefit}>{text.benefit}</p>}
        {text.conditions.length > 0 && (
          <ul className={o.conditions}>
            {text.conditions.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}
        <p className={`${u.caption} ${u.muted}`}>{text.until}</p>
      </div>
    </article>
  );
}
