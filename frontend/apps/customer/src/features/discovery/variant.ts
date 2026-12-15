// Variant wording shared by the store, the product page and the Live Liwa product rows. Pure: the caller translates.
import type { Variant } from './data';

/** What to say about stock: nothing (plenty or unknown), "Only N left", or "Sold out". */
export type StockState = { kind: 'soldOut' } | { kind: 'few'; count: number } | { kind: 'inStock' } | null;

/** Public reads always send a number (on hand minus reserved over the shop's active branches); 0 means sold out. */
export function stockState(v: Pick<Variant, 'availableQuantity'>): StockState {
  if (v.availableQuantity === null || v.availableQuantity === undefined) return null;
  if (v.availableQuantity <= 0) return { kind: 'soldOut' };
  if (v.availableQuantity < 10) return { kind: 'few', count: v.availableQuantity };
  return { kind: 'inStock' };
}

export function isSoldOut(v: Pick<Variant, 'availableQuantity'>): boolean {
  return v.availableQuantity !== null && v.availableQuantity !== undefined && v.availableQuantity <= 0;
}

/** The most a visitor can order of a variant (stock when known). */
export function maxQuantity(v: Pick<Variant, 'availableQuantity'>): number {
  return v.availableQuantity === null || v.availableQuantity === undefined ? 99 : Math.max(0, Math.min(99, v.availableQuantity));
}

/**
 * The variant's own label, hidden when it only repeats the product name ("Honey jar" on "Honey jar"), plus the unit
 * when it is not "item". `perUnit` words the unit ("per kg" / "لكل kg").
 */
export function variantLabel(product: string, v: Pick<Variant, 'label' | 'unit'>, perUnit: (unit: string) => string = (unit) => `per ${unit}`): string {
  const unit = v.unit && v.unit !== 'item' ? perUnit(v.unit) : '';
  if (product.toLowerCase().includes(v.label.toLowerCase())) return unit;
  return unit ? `${v.label} ${unit}` : v.label;
}

/** Merchant attributes safe to show: string or number values only, never nested objects. */
export function displayAttributes(...sources: (Record<string, unknown> | undefined)[]): { key: string; value: string }[] {
  const seen = new Set<string>();
  const out: { key: string; value: string }[] = [];
  for (const source of sources) {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (seen.has(key)) continue;
      if (typeof value !== 'string' && typeof value !== 'number') continue;
      const v = String(value).trim();
      if (!v) continue;
      seen.add(key);
      out.push({ key: humanKey(key), value: v });
    }
  }
  return out;
}

/** "originRegion" / "origin_region" → "Origin region". */
function humanKey(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
