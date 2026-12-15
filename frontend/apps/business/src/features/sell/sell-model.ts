// Pure helpers for the Sell composer (biz-sell §2.1): which branches can sell, one tile per sellable variant, and
// basket rules (merge duplicates, 1…min(1000, available), at most 50 lines). Unit-tested.
import type { Branch, Product } from '@liwa/api-client';
import type { BasketLine } from './sale-storage';

export const MAX_LINES = 50;
export const MAX_QTY = 1000;

/**
 * ACTIVE and within validFrom…validUntil (dates skipped while the clock is unknown); open-now first. Closed-now stays
 * sellable (selling isn't hours-gated).
 */
export function sellableBranches<B extends Pick<Branch, 'id' | 'status' | 'validFrom' | 'validUntil' | 'isOpenNow'>>(
  branches: readonly B[],
  now: number | null,
): B[] {
  return branches
    .filter((b) => b.status === 'ACTIVE')
    .filter((b) => now === null || !b.validFrom || Date.parse(b.validFrom) <= now)
    .filter((b) => now === null || !b.validUntil || now < Date.parse(b.validUntil))
    .sort((a, b) => Number(b.isOpenNow === true) - Number(a.isOpenNow === true));
}

export interface Tile {
  variantId: string;
  productId: string;
  name: Product['name'];
  /** Shown only when the product has more than one sellable variant. */
  variantLabel: string | null;
  sku: string;
  category: string;
  priceMinor: number;
  imageUrl: string | null;
}

type ProductLike = Pick<Product, 'id' | 'status' | 'category' | 'name'> & {
  media?: ReadonlyArray<{ url?: string; thumbnailUrl?: string; variants?: unknown }>;
  variants: ReadonlyArray<{ id: string; sku: string; label: string; priceMinor: number; active?: boolean }>;
};

function imageOf(p: ProductLike): string | null {
  const m = p.media?.[0] as { url?: string; thumbnailUrl?: string } | undefined;
  return m?.thumbnailUrl ?? m?.url ?? null;
}

export function tilesFrom(products: readonly ProductLike[]): Tile[] {
  const out: Tile[] = [];
  for (const p of products) {
    if (p.status !== 'ACTIVE') continue;
    const variants = p.variants.filter((v) => v.active !== false);
    for (const v of variants) {
      out.push({
        variantId: v.id,
        productId: p.id,
        name: p.name,
        variantLabel: variants.length > 1 ? v.label : null,
        sku: v.sku,
        category: p.category,
        priceMinor: v.priceMinor,
        imageUrl: imageOf(p),
      });
    }
  }
  return out;
}

/** +1 of a variant, limited by stock (when known), 1000 and 50 lines. Returns the same array when nothing changes. */
export function basketAdd(lines: readonly BasketLine[], variantId: string, available: number | undefined): BasketLine[] {
  const i = lines.findIndex((l) => l.variantId === variantId);
  const max = Math.min(MAX_QTY, available ?? MAX_QTY);
  if (i === -1) {
    if (lines.length >= MAX_LINES || max < 1) return lines as BasketLine[];
    return [...lines, { variantId, quantity: 1 }];
  }
  if (lines[i].quantity >= max) return lines as BasketLine[];
  return lines.map((l, j) => (j === i ? { ...l, quantity: l.quantity + 1 } : l));
}

/** Set a quantity (0 removes the line), clamped to 1000 and to stock when known. */
export function basketSet(lines: readonly BasketLine[], variantId: string, quantity: number, available?: number): BasketLine[] {
  const q = Math.max(0, Math.min(Math.floor(quantity), MAX_QTY, available ?? MAX_QTY));
  const i = lines.findIndex((l) => l.variantId === variantId);
  if (q === 0) return lines.filter((l) => l.variantId !== variantId);
  if (i === -1) return lines.length >= MAX_LINES ? (lines as BasketLine[]) : [...lines, { variantId, quantity: q }];
  return lines.map((l, j) => (j === i ? { ...l, quantity: q } : l));
}

/** Catalog price × quantity: a labelled estimate only. The review always shows the server's numbers. */
export function estimateMinor(lines: readonly BasketLine[], priceOf: ReadonlyMap<string, number>): number {
  return lines.reduce((sum, l) => sum + (priceOf.get(l.variantId) ?? 0) * l.quantity, 0);
}

export const itemCount = (lines: readonly BasketLine[]) => lines.reduce((n, l) => n + l.quantity, 0);

/** Same lines, branch and offer as what the server quoted? (then the draft can be opened as is) */
export function sameQuote(
  a: { branchId: string | null; offerId: string | null; lines: readonly BasketLine[] },
  b: { branchId: string | null; offerId: string | null; lines: readonly BasketLine[] },
): boolean {
  if (a.branchId !== b.branchId || (a.offerId ?? null) !== (b.offerId ?? null) || a.lines.length !== b.lines.length) return false;
  const m = new Map(a.lines.map((l) => [l.variantId, l.quantity]));
  return b.lines.every((l) => m.get(l.variantId) === l.quantity);
}
