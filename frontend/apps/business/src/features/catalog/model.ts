// Pure catalog logic (unit-tested in model.test.ts): money input, codes, stock merge, warnings and the PATCH bodies.
// Contract rules that are easy to get wrong (biz-catalog §0):
//   - a product PATCH always carries name + category; omitting name.ar CLEARS it; an omitted description, mediaIds
//     or attributes stays unchanged;
//   - a variant PATCH always carries sku, label, priceMinor, currency, unit; an omitted active stays unchanged;
//   - stock only moves by reasoned deltas, and the UI always shows the server's numbers.
import type { Inventory, Product, Variant } from '@liwa/api-client';

export type ProductStatus = Product['status'];

/** Managed product, plus the moderation overlay the API may add (backend A11). */
export type CatalogProduct = Product & { moderation?: { hidden: boolean; reason?: string | null } | null };
export type StockRow = Inventory;

// ---------------------------------------------------------------------------------------------------------------
// Money (integer fils; never parseFloat)
// ---------------------------------------------------------------------------------------------------------------

export const PRICE_MAX_MINOR = 999_999_999; // 9,999,999.99 AED

/** "25", "25.5", "25.50", "1,250.00", "٢٥٫٥٠" → fils; null when invalid or not above 0. */
export function parseAedToMinor(raw: string): number | null {
  const s = raw
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '');
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return minor > 0 ? minor : null;
}

/** 3000 → "30.00" (for an input's value). */
export function minorToInput(minor: number): string {
  const abs = Math.abs(Math.trunc(minor));
  return `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * The +/- buttons beside a price: steps of 1 AED under 20, 5 AED under 100, else 10 AED, landing on the step grid
 * (12.40 + → 13.00). Never below 1 AED. `null` (empty or unreadable price) starts from 0.
 */
export function stepPrice(minor: number | null, dir: 1 | -1): number {
  const cur = minor ?? 0;
  const base = dir > 0 ? cur : Math.max(0, cur - 1);
  const step = base < 2000 ? 100 : base < 10_000 ? 500 : 1000;
  const next = dir > 0 ? Math.floor(cur / step) * step + step : Math.ceil(cur / step) * step - step;
  return Math.min(999_999_999, Math.max(100, next));
}

/** Whole number of items typed in any digits ("٢٠" → 20); null when not a whole number in [min, max]. */
export function parseCount(raw: string, min: number, max: number): number | null {
  const s = raw
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[,٬\s]/g, '');
  if (!/^\d{1,7}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Product codes (SKU): unique per business, never shown as "SKU" in the UI
// ---------------------------------------------------------------------------------------------------------------

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function random4(rand: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 4; i++) out += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return out;
}

/** "Dates box" → "DATES-BOX-7K2Q"; a name without Latin letters → "ITEM-7K2Q". */
export function autoSku(nameEn: string, rand?: () => number): string {
  const stem = nameEn
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/^DEMO\s+/, '')
    .replace(/[^A-Z0-9]+/g, '-')
    .slice(0, 20)
    .replace(/^-+|-+$/g, '');
  return `${stem || 'ITEM'}-${random4(rand)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Stock (rows exist only for touched variant × branch pairs; a missing row is 0 / 0 / 0)
// ---------------------------------------------------------------------------------------------------------------

export interface StockNumbers {
  onHand: number;
  reserved: number;
  available: number;
}

export const LOW_STOCK = 10;

export type StockIndex = ReadonlyMap<string, StockRow>;

const stockKey = (variantId: string, branchId: string) => `${variantId}:${branchId}`;

export function indexStock(rows: readonly StockRow[]): StockIndex {
  return new Map(rows.map((r) => [stockKey(r.variantId, r.branchId), r]));
}

export function stockAt(index: StockIndex, variantId: string, branchId: string): StockRow {
  return index.get(stockKey(variantId, branchId)) ?? { variantId, branchId, onHand: 0, reserved: 0, available: 0, version: 0 };
}

/** Sum over the given branches (all rows of the variant when `branchIds` is null). */
export function variantStock(rows: readonly StockRow[], variantId: string, branchIds: readonly string[] | null): StockNumbers {
  const out = { onHand: 0, reserved: 0, available: 0 };
  for (const r of rows) {
    if (r.variantId !== variantId) continue;
    if (branchIds && !branchIds.includes(r.branchId)) continue;
    out.onHand += r.onHand;
    out.reserved += r.reserved;
    out.available += r.available;
  }
  return out;
}

/** A product's stock over its ACTIVE variants (what visitors can buy). */
export function productStock(product: Product, rows: readonly StockRow[], branchIds: readonly string[] | null): StockNumbers {
  const out = { onHand: 0, reserved: 0, available: 0 };
  for (const v of product.variants) {
    if (v.active === false) continue;
    const s = variantStock(rows, v.id, branchIds);
    out.onHand += s.onHand;
    out.reserved += s.reserved;
    out.available += s.available;
  }
  return out;
}

export type StockLevel = 'out' | 'low' | 'ok';

export function stockLevel(available: number): StockLevel {
  if (available <= 0) return 'out';
  return available < LOW_STOCK ? 'low' : 'ok';
}

/** Largest quantity that can be removed without undercutting open checkouts. */
export function maxRemovable(s: StockNumbers): number {
  return Math.max(0, s.onHand - s.reserved);
}

export type StockMode = 'add' | 'remove' | 'count';

/** The delta to send for a mode and the typed quantity (count = "I counted N" against the freshest on-hand). */
export function stockDelta(mode: StockMode, qty: number, onHand: number): number {
  if (mode === 'add') return qty;
  if (mode === 'remove') return -qty;
  return qty - onHand;
}

// ---------------------------------------------------------------------------------------------------------------
// Product summary for the list
// ---------------------------------------------------------------------------------------------------------------

export function activeVariants(p: Product): Variant[] {
  return p.variants.filter((v) => v.active !== false);
}

/** Lowest and highest active price, or null when nothing is for sale. */
export function priceRange(p: Product): { min: number; max: number } | null {
  const prices = activeVariants(p).map((v) => v.priceMinor);
  if (prices.length === 0) return null;
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

export type ProductWarning = 'noPrice' | 'noPhoto' | 'noArabic' | 'noActiveOption';

/** At most two, most important first. */
export function productWarnings(p: Product): ProductWarning[] {
  const out: ProductWarning[] = [];
  const active = activeVariants(p).length;
  if (p.status === 'ACTIVE' && active === 0) out.push('noActiveOption');
  else if (p.status !== 'ARCHIVED' && active === 0) out.push('noPrice');
  if (p.status !== 'ARCHIVED' && !p.media.some((m) => m.kind === 'IMAGE')) out.push('noPhoto');
  if (p.status !== 'ARCHIVED' && !p.name.ar?.trim()) out.push('noArabic');
  return out.slice(0, 2);
}

/** Case-insensitive name match (English or Arabic) or a code prefix. */
export function matchesSearch(p: Product, q: string): boolean {
  const needle = q.trim().toLocaleLowerCase();
  if (!needle) return true;
  if (p.name.en.toLocaleLowerCase().includes(needle)) return true;
  if (p.name.ar && p.name.ar.toLocaleLowerCase().includes(needle)) return true;
  return p.variants.some((v) => v.sku.toLocaleLowerCase().startsWith(needle));
}

// ---------------------------------------------------------------------------------------------------------------
// Details form and PATCH bodies
// ---------------------------------------------------------------------------------------------------------------

export interface DetailsForm {
  nameEn: string;
  nameAr: string;
  category: string;
  descEn: string;
  descAr: string;
}

export const DETAIL_FIELDS = ['nameEn', 'nameAr', 'category', 'descEn', 'descAr'] as const;
export type DetailField = (typeof DETAIL_FIELDS)[number];

export function detailsOf(p: Product): DetailsForm {
  return {
    nameEn: p.name.en,
    nameAr: p.name.ar ?? '',
    category: p.category,
    descEn: p.description?.en ?? '',
    descAr: p.description?.ar ?? '',
  };
}

const norm = (v: string) => v.trim();

export function sameDetails(a: DetailsForm, b: DetailsForm): boolean {
  return DETAIL_FIELDS.every((f) => norm(a[f]) === norm(b[f]));
}

export function changedFields(a: DetailsForm, b: DetailsForm): DetailField[] {
  return DETAIL_FIELDS.filter((f) => norm(a[f]) !== norm(b[f]));
}

/**
 * PATCH body for a product, always built from the SERVER copy: `form` = the details to save (null keeps the saved
 * ones, so a photo or status change never saves half-typed edits). Send with `ifMatch: server.version`.
 */
export function productPatch(
  server: Product,
  form: DetailsForm | null,
  extra: { status?: ProductStatus; mediaIds?: string[] } = {},
): Record<string, unknown> {
  const src = form ?? detailsOf(server);
  const body: Record<string, unknown> = {
    name: norm(src.nameAr) ? { en: norm(src.nameEn), ar: norm(src.nameAr) } : { en: norm(src.nameEn) },
    category: norm(src.category),
  };
  if (norm(src.descEn)) body.description = norm(src.descAr) ? { en: norm(src.descEn), ar: norm(src.descAr) } : { en: norm(src.descEn) };
  if (extra.mediaIds) body.mediaIds = extra.mediaIds;
  if (extra.status) body.status = extra.status;
  return body;
}

/**
 * Three-way merge after a 412 (§4.5): a field changed only on one side takes that side; a field changed on both sides
 * to different values is a conflict (the person chooses). `merged` holds mine for my changes and theirs otherwise.
 */
export function mergeDetails(base: DetailsForm, theirs: DetailsForm, mine: DetailsForm): { merged: DetailsForm; conflicts: DetailField[] } {
  const merged = { ...theirs };
  const conflicts: DetailField[] = [];
  for (const f of DETAIL_FIELDS) {
    const iChanged = norm(mine[f]) !== norm(base[f]);
    const theyChanged = norm(theirs[f]) !== norm(base[f]);
    if (iChanged) merged[f] = mine[f];
    if (iChanged && theyChanged && norm(mine[f]) !== norm(theirs[f])) conflicts.push(f);
  }
  return { merged, conflicts };
}

export interface VariantForm {
  sku: string;
  label: string;
  unit: string;
  priceMinor: number;
  active: boolean;
}

/** Full variant body (create, or PATCH where every one of these is required). taxCode/attributes are never sent. */
export function variantBody(f: VariantForm): Record<string, unknown> {
  return { sku: f.sku.trim(), label: f.label.trim(), priceMinor: f.priceMinor, currency: 'AED', unit: f.unit.trim(), active: f.active };
}

/** PATCH body for an existing variant with some fields changed (everything else from the server copy). */
export function variantPatch(v: Variant, change: Partial<VariantForm> = {}): Record<string, unknown> {
  return variantBody({
    sku: change.sku ?? v.sku,
    label: change.label ?? v.label,
    unit: change.unit ?? v.unit,
    priceMinor: change.priceMinor ?? v.priceMinor,
    active: change.active ?? v.active !== false,
  });
}

/** Changing these needs products.write on top of products.price.write. */
export function descriptiveChange(v: Variant, f: Pick<VariantForm, 'sku' | 'label' | 'unit'>): boolean {
  return f.sku.trim() !== v.sku || f.label.trim() !== v.label || f.unit.trim() !== v.unit;
}

/** Replace (or append) a variant in a product, keeping the known stock total when the API omits it. */
export function withVariant(p: CatalogProduct, v: Variant): CatalogProduct {
  const i = p.variants.findIndex((x) => x.id === v.id);
  if (i === -1) return { ...p, variants: [...p.variants, { ...v, availableQuantity: v.availableQuantity ?? 0 }] };
  const variants = p.variants.slice();
  variants[i] = { ...v, availableQuantity: v.availableQuantity ?? p.variants[i].availableQuantity };
  return { ...p, variants };
}

/** Apply returned balances onto a stock list (server numbers only). */
export function withStockRow(rows: readonly StockRow[], row: StockRow): StockRow[] {
  const i = rows.findIndex((r) => r.variantId === row.variantId && r.branchId === row.branchId);
  if (i === -1) return [...rows, row];
  const next = rows.slice();
  next[i] = row;
  return next;
}
