// "Order again" (FE-028/FE-029): rebuild the one-merchant basket from an earlier order using the business's products
// as they are today. Current prices and stock win; whatever changed is written down as a note so the checkout can
// highlight it ("Price updated, was …", "You asked for 3", "… is no longer sold"). Pure: the button applies the plan.
import type { Cart, CartLine } from '@/core/cart';
import { cleanName } from '@/core/format';
import type { ReorderNote } from './freshness';
import type { OrderSummary } from './types';

export interface ReorderVariant {
  id: string;
  label: string;
  priceMinor: number;
  unit?: string;
  active: boolean;
  availableQuantity: number | null;
}

export interface ReorderProduct {
  name: { en?: string; ar?: string } | string;
  status?: string;
  variants: ReorderVariant[];
}

export interface ReorderPlan {
  owner: Omit<Cart, 'lines'>;
  lines: Array<{ line: Omit<CartLine, 'quantity'>; quantity: number }>;
  notes: ReorderNote[];
}

function productTitle(p: ReorderProduct): string {
  return cleanName(typeof p.name === 'string' ? p.name : (p.name.en ?? p.name.ar ?? ''));
}

/** The same label the storefront writes into the basket ("Dates pack", "per kg"). */
function variantLabel(product: string, v: ReorderVariant): string {
  const unit = v.unit && v.unit !== 'item' ? ` per ${v.unit}` : '';
  return product.toLowerCase().includes(v.label.toLowerCase()) ? unit.trim() : `${v.label}${unit}`;
}

export function planReorder(
  order: Pick<OrderSummary, 'businessId' | 'lines'>,
  products: ReorderProduct[],
  branch: { id: string; name: string },
  businessName: string,
): ReorderPlan {
  const byVariant = new Map<string, { p: ReorderProduct; v: ReorderVariant }>();
  for (const p of products) for (const v of p.variants) byVariant.set(v.id, { p, v });

  const wanted = new Map<string, { name: string; quantity: number; unitPriceMinor?: number }>();
  for (const l of order.lines) {
    if (!l.variantId || l.quantity <= 0) continue;
    const prev = wanted.get(l.variantId);
    wanted.set(l.variantId, {
      name: cleanName(l.name),
      quantity: (prev?.quantity ?? 0) + l.quantity,
      unitPriceMinor: prev?.unitPriceMinor ?? l.unitPriceMinor,
    });
  }

  const plan: ReorderPlan = {
    owner: { businessId: order.businessId, businessName, branchId: branch.id, branchName: branch.name },
    lines: [],
    notes: [],
  };

  for (const [variantId, w] of wanted) {
    const hit = byVariant.get(variantId);
    const sellable = hit && hit.v.active && (hit.p.status === undefined || hit.p.status === 'ACTIVE');
    if (!hit || !sellable) {
      plan.notes.push({ variantId, kind: 'GONE', name: w.name });
      continue;
    }
    const name = productTitle(hit.p);
    const available = hit.v.availableQuantity;
    const quantity = available === null ? w.quantity : Math.min(w.quantity, Math.max(0, available));
    if (quantity < w.quantity) {
      plan.notes.push({ variantId, kind: 'STOCK', name, requested: w.quantity, ...(quantity === 0 ? { soldOut: true } : {}) });
    }
    if (w.unitPriceMinor !== undefined && w.unitPriceMinor !== hit.v.priceMinor) {
      plan.notes.push({ variantId, kind: 'PRICE', name, oldPriceMinor: w.unitPriceMinor });
    }
    if (quantity > 0) {
      plan.lines.push({
        line: { variantId, productName: name, label: variantLabel(name, hit.v), unitPriceMinor: hit.v.priceMinor },
        quantity,
      });
    }
  }
  return plan;
}
