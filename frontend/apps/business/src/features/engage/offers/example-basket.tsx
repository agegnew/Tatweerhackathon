'use client';

// "Example basket" in the offer preview (biz-engage §3.2.2 step 8, §11.4): quantities of eligible products,
// pre-filled with the smallest basket that qualifies, then subtotal, discount and total from the client port of the
// server math. Labelled as an example: the real price is the server's quote at checkout.
import { useState } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { QuantityStepper } from '@liwa/ui';
import type { CatalogProduct } from '../shared/api';
import { sharedStyles as sh } from '../shared/ui';
import { offersCopy } from './copy';
import { computeOfferDiscount, missingUnits, type MathKind, type MathLine, type MathRules } from './offer-math';

const MAX_QTY = 20;
const MAX_LINES = 3;

interface Item {
  variantId: string;
  name: string;
  lang: string;
  priceMinor: number;
}

/** Sellable variants in the offer's scope, cheapest first (at most 3 lines). */
export function sellableItems(catalog: readonly CatalogProduct[], scope: readonly string[], locale: 'en' | 'ar'): Item[] {
  const inScope = scope.length ? new Set(scope) : null;
  const items: Item[] = [];
  for (const p of catalog) {
    if (p.status !== 'ACTIVE') continue;
    const name = pickText(p.name, locale);
    for (const v of p.variants) {
      if (v.active === false || (inScope && !inScope.has(v.id))) continue;
      items.push({ variantId: v.id, name: p.variants.length > 1 && v.label ? `${name.text} · ${v.label}` : name.text, lang: name.lang, priceMinor: v.priceMinor });
    }
  }
  return items.sort((a, b) => a.priceMinor - b.priceMinor).slice(0, MAX_LINES);
}

/** Smallest basket that qualifies: enough units for BOGO/BUNDLE on the first line, then up to the minimum spend. */
function defaultQuantities(kind: MathKind, rules: MathRules, items: Item[]): number[] {
  const qty = items.map(() => 0);
  if (!items.length) return qty;
  qty[0] = kind === 'BOGO' ? (rules.buyQuantity ?? 1) + (rules.freeQuantity ?? 1) : kind === 'BUNDLE' ? (rules.buyQuantity ?? 2) : 1;
  qty[0] = Math.min(MAX_QTY, Math.max(1, qty[0]));
  while (qty[0] < MAX_QTY && qty[0] * items[0].priceMinor < rules.minimumSpendMinor) qty[0]++;
  return qty;
}

export function ExampleBasket({ kind, rules, catalog }: { kind: MathKind; rules: MathRules; catalog: readonly CatalogProduct[] }) {
  const t = useT(offersCopy);
  const f = useFormat();
  const { locale } = useLocale();
  // Quantities the merchant changed, by variant. Untouched lines follow the terms as they change.
  const [picked, setPicked] = useState<Record<string, number>>({});

  // The example draws from every sellable product when the offer covers all, else from the chosen ones; for an
  // "all products" offer one extra uncovered line is never needed.
  const items = sellableItems(catalog, rules.eligibleVariantIds, locale);
  if (!items.length) return <p className={sh.note}>{t('preview.noItems')}</p>;

  const defaults = defaultQuantities(kind, rules, items);
  const qty = items.map((it, i) => picked[it.variantId] ?? defaults[i]);
  const lines: MathLine[] = items
    .map((it, i) => ({ index: i, variantId: it.variantId, quantity: qty[i], unitPriceMinor: it.priceMinor, lineSubtotalMinor: qty[i] * it.priceMinor }))
    .filter((l) => l.quantity > 0);
  const subtotal = lines.reduce((s, l) => s + l.lineSubtotalMinor, 0);
  const outcome = lines.length ? computeOfferDiscount(kind, rules, lines) : ({ ok: false, reason: 'NO_ELIGIBLE_ITEMS' } as const);
  const discount = outcome.ok ? outcome.totalMinor : 0;

  let reason: string | null = null;
  if (!outcome.ok) {
    reason =
      outcome.reason === 'QUANTITY_NOT_MET'
        ? t('preview.QUANTITY_NOT_MET', { count: missingUnits(kind, rules, lines) })
        : t(`preview.${outcome.reason}`);
  }

  return (
    <div className={sh.windowBox}>
      <ul className={sh.basket}>
        {items.map((it, i) => (
          <li key={it.variantId} className={sh.basketLine}>
            <span className={sh.basketName}>
              <span lang={it.lang} dir="auto">
                {it.name}
              </span>
              <br />
              <span className={sh.note}>{f.money(it.priceMinor)}</span>
            </span>
            <QuantityStepper
              value={qty[i]}
              min={0}
              max={MAX_QTY}
              name={it.name}
              onChange={(n) => setPicked((prev) => ({ ...prev, [it.variantId]: n }))}
            />
          </li>
        ))}
      </ul>
      <dl className={sh.totals}>
        <div>
          <dt>{t('preview.subtotal')}</dt>
          <dd>{f.money(subtotal)}</dd>
        </div>
        <div className={discount > 0 ? sh.saving : undefined}>
          <dt>{t('preview.discount')}</dt>
          <dd>{discount > 0 ? `−${f.money(discount)}` : f.money(0)}</dd>
        </div>
        <div className={sh.totalStrong}>
          <dt>{t('preview.total')}</dt>
          <dd>{f.money(subtotal - discount)}</dd>
        </div>
      </dl>
      {reason && (
        <p className={sh.note} role="status">
          {reason}
        </p>
      )}
      <p className={sh.note}>{t('preview.exampleNote')}</p>
    </div>
  );
}
