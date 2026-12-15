import type { BasketLine } from './freshness';
import type { PublicOffer } from './types';

/**
 * What the chosen offer would take off this basket, so the total before "Pay" already shows it. Mirrors the server's
 * math (backend features/offers/offer-math.ts); the server still decides when the order is placed, and says why if the
 * offer does not apply (the page then offers to order without it). 0 when the offer would not apply.
 */
export function offerSavingMinor(offer: PublicOffer | null | undefined, lines: readonly BasketLine[]): number {
  const r = offer?.rules;
  if (!offer || !r) return 0;
  const scope = r.eligibleVariantIds?.length ? new Set(r.eligibleVariantIds) : null;
  const eligible = lines.filter((l) => l.quantity > 0 && (!scope || scope.has(l.variantId)));
  if (!eligible.length) return 0;
  const basket = lines.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0);
  if (basket < (r.minimumSpendMinor ?? 0)) return 0;
  const eligibleSubtotal = eligible.reduce((s, l) => s + l.unitPriceMinor * l.quantity, 0);
  const units = eligible.flatMap((l) => Array<number>(l.quantity).fill(l.unitPriceMinor));

  let saving = 0;
  if (offer.kind === 'BOGO') {
    const buy = r.buyQuantity ?? 0;
    const free = r.freeQuantity ?? 0;
    if (buy < 1 || free < 1 || units.length < buy + free) return 0;
    // The cheapest units are the free ones.
    const freeCount = Math.floor(units.length / (buy + free)) * free;
    saving = [...units].sort((a, b) => a - b).slice(0, freeCount).reduce((s, p) => s + p, 0);
  } else if (offer.kind === 'BUNDLE') {
    const size = r.buyQuantity ?? 0;
    const price = r.bundlePriceMinor ?? 0;
    if (size < 1 || units.length < size) return 0;
    // Bundles are filled most expensive first.
    const sorted = [...units].sort((a, b) => b - a);
    for (let b = 0; b < Math.floor(sorted.length / size); b++) {
      const value = sorted.slice(b * size, (b + 1) * size).reduce((s, p) => s + p, 0);
      saving += Math.max(0, value - price);
    }
  } else if (r.percentBps !== undefined) {
    saving = Math.floor((eligibleSubtotal * r.percentBps) / 10_000);
  } else if (r.fixedMinor !== undefined) {
    saving = r.fixedMinor;
  }
  return Math.max(0, Math.min(saving, eligibleSubtotal));
}
