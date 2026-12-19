// The Liwa Box rules, mirrored on the client for instant feedback while choosing (FE-036): exact item count (units,
// not names), the shop range, the per-item caps and stock. The server re-checks everything when it prices and holds
// the box; its answer always wins. Pure functions, unit-tested.
import type { Campaign, EligibleProduct, Selection } from './types';

/** Why an item cannot be added (or why a chosen item is a problem). The UI turns these into words. */
export type BlockReason =
  | { kind: 'SOLD_OUT' }
  | { kind: 'STOCK_LIMIT'; available: number }
  | { kind: 'ONE_PER_BOX' }
  | { kind: 'MAX_PER_BOX'; max: number }
  | { kind: 'BOX_FULL' }
  | { kind: 'MAX_SHOPS'; max: number }
  | { kind: 'MAX_PER_SKU'; max: number };

export interface BoxStatus {
  /** Units chosen. */
  count: number;
  required: number;
  /** Units still to add (0 when full or over). */
  remaining: number;
  /** Units over the required count (after a rules change). */
  over: number;
  shops: ReadonlySet<string>;
  minShops: number;
  maxShops: number;
  /** More shops needed to reach the minimum. */
  shopsNeeded: number;
  tooManyShops: boolean;
  /** Chosen items that are no longer possible as chosen (sold out, lower stock, lower cap). */
  problems: Record<string, BlockReason>;
  ready: boolean;
}

export function qtyOf(selection: Selection, p: EligibleProduct): number {
  const q = selection[p.campaignProductId];
  return typeof q === 'number' && q > 0 ? Math.floor(q) : 0;
}

function capOf(p: EligibleProduct): number {
  return Math.max(0, Math.min(p.maximumPerBox, p.availableQuantity));
}

/** Count, shops and readiness of a selection against the campaign. Unknown ids are ignored. */
export function boxStatus(campaign: Pick<Campaign, 'rules' | 'eligibleProducts'>, selection: Selection): BoxStatus {
  const { rules } = campaign;
  let count = 0;
  const shops = new Set<string>();
  const problems: Record<string, BlockReason> = {};
  for (const p of campaign.eligibleProducts) {
    const q = qtyOf(selection, p);
    if (q === 0) continue;
    count += q;
    shops.add(p.businessId);
    if (p.availableQuantity <= 0) problems[p.campaignProductId] = { kind: 'SOLD_OUT' };
    else if (q > p.availableQuantity) problems[p.campaignProductId] = { kind: 'STOCK_LIMIT', available: p.availableQuantity };
    else if (q > p.maximumPerBox) {
      problems[p.campaignProductId] = p.maximumPerBox <= 1 ? { kind: 'ONE_PER_BOX' } : { kind: 'MAX_PER_BOX', max: p.maximumPerBox };
    }
  }
  const required = rules.itemCount;
  const minShops = rules.minimumDistinctBusinesses;
  const maxShops = rules.maximumDistinctBusinesses;
  const shopsNeeded = Math.max(0, minShops - shops.size);
  const tooManyShops = shops.size > maxShops;
  return {
    count,
    required,
    remaining: Math.max(0, required - count),
    over: Math.max(0, count - required),
    shops,
    minShops,
    maxShops,
    shopsNeeded,
    tooManyShops,
    problems,
    ready: count === required && shopsNeeded === 0 && !tooManyShops && Object.keys(problems).length === 0,
  };
}

/** Why one more of `p` cannot be added right now, or null when it can. */
export function addBlockReason(campaign: Pick<Campaign, 'rules' | 'eligibleProducts'>, selection: Selection, p: EligibleProduct): BlockReason | null {
  if (p.availableQuantity <= 0) return { kind: 'SOLD_OUT' };
  const q = qtyOf(selection, p);
  if (q >= capOf(p)) {
    if (p.availableQuantity < p.maximumPerBox) return { kind: 'STOCK_LIMIT', available: p.availableQuantity };
    return p.maximumPerBox <= 1 ? { kind: 'ONE_PER_BOX' } : { kind: 'MAX_PER_BOX', max: p.maximumPerBox };
  }
  const status = boxStatus(campaign, selection);
  if (status.count >= status.required) return { kind: 'BOX_FULL' };
  if (!status.shops.has(p.businessId) && status.shops.size >= status.maxShops) return { kind: 'MAX_SHOPS', max: status.maxShops };
  const sameVariant = campaign.eligibleProducts.filter((o) => o.variant.id === p.variant.id).reduce((n, o) => n + qtyOf(selection, o), 0);
  if (sameVariant >= campaign.rules.maximumPerSku) return { kind: 'MAX_PER_SKU', max: campaign.rules.maximumPerSku };
  return null;
}

/**
 * A stored selection against the current campaign: keeps the items that are still in the box (with their quantity),
 * drops the ones that left it, and says whether anything was dropped. Nothing is ever swapped for something else.
 */
export function reconcileSelection(campaign: Pick<Campaign, 'eligibleProducts'>, selection: Selection): { items: Selection; dropped: number } {
  const ids = new Set(campaign.eligibleProducts.map((p) => p.campaignProductId));
  const items: Selection = {};
  let dropped = 0;
  for (const [id, q] of Object.entries(selection)) {
    if (!(typeof q === 'number' && q > 0)) continue;
    if (ids.has(id)) items[id] = Math.floor(q);
    else dropped++;
  }
  return { items, dropped };
}

/** The quote/order body items, in a stable order. */
export function selectionItems(selection: Selection): Array<{ campaignProductId: string; quantity: number }> {
  return Object.entries(selection)
    .filter(([, q]) => q > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([campaignProductId, quantity]) => ({ campaignProductId, quantity }));
}

/** "PRICE_CHANGED: the box total changed…" → "PRICE_CHANGED" (re-quote issues are strings, backend gap G6). */
export function issueCode(issue: string): string {
  const i = issue.indexOf(':');
  return (i === -1 ? issue : issue.slice(0, i)).trim();
}

/** One key per chosen unit, in the campaign's order: `${campaignProductId}#${n}`. */
export function unitKeys(campaign: Pick<Campaign, 'eligibleProducts'>, selection: Selection): string[] {
  return campaign.eligibleProducts.flatMap((p) => Array.from({ length: qtyOf(selection, p) }, (_, n) => `${p.campaignProductId}#${n}`));
}

/** Keeps every placed unit where it is and puts newcomers in the lowest free compartment. Extra units (beyond the
 *  compartments) are left out until a place frees up. */
export function placeUnits(prev: Record<string, number>, keys: string[], capacity: number): Record<string, number> {
  const next: Record<string, number> = {};
  for (const k of keys) if (prev[k] !== undefined && prev[k] < capacity) next[k] = prev[k];
  const used = new Set(Object.values(next));
  let free = 0;
  for (const k of keys) {
    if (next[k] !== undefined) continue;
    while (used.has(free)) free++;
    if (free >= capacity) break;
    next[k] = free;
    used.add(free);
  }
  return next;
}

/**
 * "Fill for me": adds allowed items at random until the box is full, keeping what is already chosen. It prefers items
 * not yet in the box, and brings in new shops early enough to meet the minimum. Every pick passes addBlockReason, so the
 * result never breaks a rule the client knows.
 */
export function autoFill(campaign: Pick<Campaign, 'rules' | 'eligibleProducts'>, selection: Selection, random: () => number = Math.random): Selection {
  // A random walk can paint itself into a corner (the shop limit reached with too few items left), so try a few.
  let best = selection;
  for (let attempt = 0; attempt < 30; attempt++) {
    const next = fillOnce(campaign, selection, random);
    if (boxStatus(campaign, next).ready) return next;
    if (boxStatus(campaign, next).count > boxStatus(campaign, best).count) best = next;
  }
  return best;
}

function fillOnce(campaign: Pick<Campaign, 'rules' | 'eligibleProducts'>, selection: Selection, random: () => number): Selection {
  const next: Selection = { ...selection };
  const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length) % list.length];
  for (let guard = 0; guard < 200; guard++) {
    const st = boxStatus(campaign, next);
    if (st.count >= st.required) break;
    const allowed = campaign.eligibleProducts.filter((p) => addBlockReason(campaign, next, p) === null);
    if (!allowed.length) break;
    const newShops = allowed.filter((p) => !st.shops.has(p.businessId));
    const mustWiden = st.shopsNeeded > 0 && (st.remaining <= st.shopsNeeded || random() < 0.5);
    const pool = mustWiden && newShops.length ? newShops : allowed;
    const fresh = pool.filter((p) => qtyOf(next, p) === 0);
    const p = pick(fresh.length ? fresh : pool);
    next[p.campaignProductId] = qtyOf(next, p) + 1;
  }
  return next;
}
