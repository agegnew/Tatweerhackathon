// Freshness check for the online order (FE-028): compare the basket kept in this browser with the business's products
// as they are now, and say per line what changed. Pure functions; the page renders the result. Nothing is ever dropped
// silently: a line that cannot be ordered stays visible with its reason until the visitor removes or adjusts it.
// The server prices the order again when it is placed, and that price is the one the visitor pays.

export interface FreshVariant {
  id: string;
  priceMinor: number;
  active: boolean;
  availableQuantity: number | null;
}

export interface FreshProduct {
  status?: string;
  variants: FreshVariant[];
}

/** Why a line cannot be ordered as it is: no longer sold, or fewer left than asked (0 = sold out). */
export type LineIssue = { kind: 'GONE' } | { kind: 'STOCK'; available: number };

export interface BasketLine {
  variantId: string;
  unitPriceMinor: number;
  quantity: number;
}

export interface LineCheck {
  issue?: LineIssue;
  /** Today's unit price when known, else the basket's. */
  priceMinor: number;
  /** The earlier price, when it changed. */
  oldPriceMinor?: number;
  /** "You asked for 3": the reorder could only add fewer. */
  requested?: number;
}

/** What "Order again" could not carry over as it was (sessionStorage, read by the checkout). */
export interface ReorderNote {
  variantId: string;
  kind: 'PRICE' | 'STOCK' | 'GONE';
  name: string;
  oldPriceMinor?: number;
  requested?: number;
  /** STOCK only: none were left, so the line is not in the basket. */
  soldOut?: boolean;
}

export interface ReorderNotes {
  businessId: string;
  notes: ReorderNote[];
}

export const REORDER_NOTES_KEY = 'liwa.reorder.notes.v1';

export interface VariantIndexEntry {
  variant: FreshVariant;
  /** Product published and variant active. */
  sellable: boolean;
}

export function indexProducts(products: FreshProduct[] | undefined): Map<string, VariantIndexEntry> | undefined {
  if (!products) return undefined;
  const map = new Map<string, VariantIndexEntry>();
  for (const p of products) {
    const productLive = p.status === undefined || p.status === 'ACTIVE';
    for (const v of p.variants) map.set(v.id, { variant: v, sellable: productLive && v.active });
  }
  return map;
}

export function checkLine(
  line: BasketLine,
  index: Map<string, VariantIndexEntry> | undefined,
  server?: LineIssue,
  notes: readonly ReorderNote[] = [],
): LineCheck {
  const priceNote = notes.find((n) => n.variantId === line.variantId && n.kind === 'PRICE');
  const stockNote = notes.find((n) => n.variantId === line.variantId && n.kind === 'STOCK');
  const entry = index?.get(line.variantId);
  const out: LineCheck = { priceMinor: line.unitPriceMinor };

  if (server?.kind === 'GONE' || (index && (!entry || !entry.sellable))) {
    out.issue = { kind: 'GONE' };
  } else {
    const known = entry?.variant.availableQuantity;
    const fromServer = server?.kind === 'STOCK' ? server.available : undefined;
    const limits = [known, fromServer].filter((n): n is number => typeof n === 'number');
    if (limits.length) {
      const available = Math.max(0, Math.min(...limits));
      if (line.quantity > available) out.issue = { kind: 'STOCK', available };
    }
  }

  if (entry && entry.variant.priceMinor !== line.unitPriceMinor) {
    out.priceMinor = entry.variant.priceMinor;
    out.oldPriceMinor = line.unitPriceMinor;
  } else if (priceNote?.oldPriceMinor !== undefined && priceNote.oldPriceMinor !== out.priceMinor) {
    out.oldPriceMinor = priceNote.oldPriceMinor;
  }
  if (stockNote?.requested !== undefined && stockNote.requested > line.quantity) out.requested = stockNote.requested;
  return out;
}

/** Reorder notes for lines that are not in the basket: items no longer sold, or sold out today. */
export function missingNotes(notes: readonly ReorderNote[], inBasket: ReadonlySet<string>): ReorderNote[] {
  return notes.filter((n) => !inBasket.has(n.variantId) && (n.kind === 'GONE' || (n.kind === 'STOCK' && n.soldOut)));
}

/** Display estimate at today's prices (the server still decides the real total). */
export function estimateMinor(lines: BasketLine[], checks: Map<string, LineCheck>): number {
  return lines.reduce((sum, l) => sum + (checks.get(l.variantId)?.priceMinor ?? l.unitPriceMinor) * l.quantity, 0);
}

/** One `error.details` entry (the API's detail objects are open records). */
type DetailLike = Readonly<Record<string, unknown>>;

/** Line issues from a 409 STOCK_CHANGED or 422 VARIANT_UNAVAILABLE answer (other errors give none). */
export function issuesFromError(code: string, details: ReadonlyArray<DetailLike>): Record<string, LineIssue> {
  const out: Record<string, LineIssue> = {};
  for (const d of details) {
    if (typeof d.variantId !== 'string') continue;
    if (code === 'STOCK_CHANGED' && typeof d.available === 'number') out[d.variantId] = { kind: 'STOCK', available: Math.max(0, d.available) };
    else if (code === 'VARIANT_UNAVAILABLE') out[d.variantId] = { kind: 'GONE' };
  }
  return out;
}
