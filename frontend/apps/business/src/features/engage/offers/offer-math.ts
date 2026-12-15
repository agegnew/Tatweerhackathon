// Client port of backend/src/features/offers/offer-math.ts (computeOfferDiscount and its helpers), used ONLY for the
// composer's example basket ("Example. The final price is set at checkout."). The API has no preview quote for
// unpublished terms (gap G1); the real price is always the server's quote in Sell and at checkout.
// Integer-only, BigInt where a product can exceed 2^53. Kept identical to the server; tests copied in offer-math.test.ts.

export type MathKind = 'PERCENT' | 'FIXED' | 'BOGO' | 'BUNDLE' | 'PASSPORT' | 'RETURNING_CUSTOMER';

export interface MathRules {
  eligibleVariantIds: string[];
  percentBps?: number;
  fixedMinor?: number;
  buyQuantity?: number;
  freeQuantity?: number;
  bundlePriceMinor?: number;
  minimumSpendMinor: number;
}

export interface MathLine {
  index: number;
  variantId: string;
  quantity: number;
  unitPriceMinor: number;
  lineSubtotalMinor: number;
}

export type IneligibleReason = 'NO_ELIGIBLE_ITEMS' | 'MINIMUM_SPEND_NOT_MET' | 'QUANTITY_NOT_MET' | 'NO_DISCOUNT';

export type DiscountOutcome =
  | { ok: true; lineDiscounts: Array<{ index: number; discountMinor: number }>; totalMinor: number }
  | { ok: false; reason: IneligibleReason };

/** Splits `total` across `weights` proportionally; requires 0 <= total <= sum(weights). */
export function allocateProportionally(total: number, weights: number[]): number[] {
  const W = weights.reduce((s, w) => s + BigInt(w), 0n);
  const T = BigInt(total);
  if (T < 0n || T > W) throw new Error('allocation total out of range');
  if (W === 0n) return weights.map(() => 0);
  const base = weights.map((w) => (T * BigInt(w)) / W);
  const rem = weights.map((w) => (T * BigInt(w)) % W);
  let left = T - base.reduce((s, b) => s + b, 0n);
  const order = weights.map((_, i) => i).sort((a, b) => (rem[b] > rem[a] ? 1 : rem[b] < rem[a] ? -1 : a - b));
  for (const i of order) {
    if (left <= 0n) break;
    if (rem[i] > 0n) {
      base[i] += 1n;
      left -= 1n;
    }
  }
  return base.map(Number);
}

function eligibleLines(rules: MathRules, lines: MathLine[]): MathLine[] {
  if (!rules.eligibleVariantIds.length) return lines;
  const scope = new Set(rules.eligibleVariantIds);
  return lines.filter((l) => scope.has(l.variantId));
}

function proportional(total: number, eligible: MathLine[]): Array<{ index: number; discountMinor: number }> {
  const shares = allocateProportionally(total, eligible.map((l) => l.lineSubtotalMinor));
  return eligible.map((l, i) => ({ index: l.index, discountMinor: shares[i] }));
}

/** Cheapest `freeCount` eligible units are free (ties: lower line index first). */
function bogo(eligible: MathLine[], buy: number, free: number): Array<{ index: number; discountMinor: number }> {
  const units = eligible.reduce((s, l) => s + l.quantity, 0);
  let freeCount = Math.floor(units / (buy + free)) * free;
  const out = new Map<number, number>();
  for (const l of [...eligible].sort((a, b) => a.unitPriceMinor - b.unitPriceMinor || a.index - b.index)) {
    if (freeCount <= 0) break;
    const take = Math.min(freeCount, l.quantity);
    out.set(l.index, take * l.unitPriceMinor);
    freeCount -= take;
  }
  return [...out].map(([index, discountMinor]) => ({ index, discountMinor }));
}

/** `size` eligible units for `price`, grouped most-expensive-first; each bundle's saving is split by unit price. */
function bundle(eligible: MathLine[], size: number, price: number): Array<{ index: number; discountMinor: number }> {
  const runs = [...eligible].sort((a, b) => b.unitPriceMinor - a.unitPriceMinor || a.index - b.index).map((l) => ({ ...l, left: l.quantity }));
  const bundles = Math.floor(eligible.reduce((s, l) => s + l.quantity, 0) / size);
  const out = new Map<number, number>();
  let r = 0;
  for (let b = 0; b < bundles; b++) {
    const parts: Array<{ index: number; qty: number; unit: number }> = [];
    let need = size;
    while (need > 0) {
      const run = runs[r];
      const take = Math.min(need, run.left);
      parts.push({ index: run.index, qty: take, unit: run.unitPriceMinor });
      run.left -= take;
      need -= take;
      if (run.left === 0) r++;
    }
    const value = parts.reduce((s, p) => s + p.qty * p.unit, 0);
    const saving = Math.max(0, value - price);
    if (!saving) continue;
    const shares = allocateProportionally(saving, parts.map((p) => p.qty * p.unit));
    parts.forEach((p, i) => out.set(p.index, (out.get(p.index) ?? 0) + shares[i]));
  }
  return [...out].filter(([, d]) => d > 0).map(([index, discountMinor]) => ({ index, discountMinor }));
}

/** Discount of one offer's terms on a priced basket (list prices only; no other promotion applies). */
export function computeOfferDiscount(kind: MathKind, rules: MathRules, lines: MathLine[]): DiscountOutcome {
  const eligible = eligibleLines(rules, lines);
  if (!eligible.length) return { ok: false, reason: 'NO_ELIGIBLE_ITEMS' };
  const basket = lines.reduce((s, l) => s + l.lineSubtotalMinor, 0);
  if (basket < rules.minimumSpendMinor) return { ok: false, reason: 'MINIMUM_SPEND_NOT_MET' };
  const eligibleSubtotal = eligible.reduce((s, l) => s + l.lineSubtotalMinor, 0);

  let lineDiscounts: Array<{ index: number; discountMinor: number }>;
  if (kind === 'BOGO') {
    const units = eligible.reduce((s, l) => s + l.quantity, 0);
    if (units < rules.buyQuantity! + rules.freeQuantity!) return { ok: false, reason: 'QUANTITY_NOT_MET' };
    lineDiscounts = bogo(eligible, rules.buyQuantity!, rules.freeQuantity!);
  } else if (kind === 'BUNDLE') {
    const units = eligible.reduce((s, l) => s + l.quantity, 0);
    if (units < rules.buyQuantity!) return { ok: false, reason: 'QUANTITY_NOT_MET' };
    lineDiscounts = bundle(eligible, rules.buyQuantity!, rules.bundlePriceMinor!);
  } else if (rules.percentBps !== undefined) {
    const total = Number((BigInt(eligibleSubtotal) * BigInt(rules.percentBps)) / 10_000n);
    lineDiscounts = proportional(total, eligible);
  } else if (rules.fixedMinor !== undefined) {
    lineDiscounts = proportional(Math.min(rules.fixedMinor, eligibleSubtotal), eligible);
  } else {
    return { ok: false, reason: 'NO_DISCOUNT' };
  }
  lineDiscounts = lineDiscounts.filter((d) => d.discountMinor > 0);
  const totalMinor = lineDiscounts.reduce((s, d) => s + d.discountMinor, 0);
  if (totalMinor <= 0) return { ok: false, reason: 'NO_DISCOUNT' };
  const byIndex = new Map(lines.map((l) => [l.index, l]));
  for (const d of lineDiscounts) {
    const l = byIndex.get(d.index);
    if (!l || !Number.isSafeInteger(d.discountMinor) || d.discountMinor > l.lineSubtotalMinor) throw new Error('offer discount exceeds line value');
  }
  return { ok: true, lineDiscounts: lineDiscounts.sort((a, b) => a.index - b.index), totalMinor };
}

/** Units still missing for BOGO / BUNDLE (for "Add {n} more eligible items"). */
export function missingUnits(kind: MathKind, rules: MathRules, lines: MathLine[]): number {
  const units = eligibleLines(rules, lines).reduce((s, l) => s + l.quantity, 0);
  const need = kind === 'BOGO' ? (rules.buyQuantity ?? 0) + (rules.freeQuantity ?? 0) : kind === 'BUNDLE' ? (rules.buyQuantity ?? 0) : 0;
  return Math.max(0, need - units);
}
