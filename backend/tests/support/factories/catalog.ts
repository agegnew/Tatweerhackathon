import { randomUUID } from 'node:crypto';
import { Db } from '../../../src/core/database/db';

/** Product + one active variant (+ optional stock at a branch). Price in fils (20000 = AED 200.00). */
export async function createProduct(
  db: Db,
  opts: {
    businessId: string;
    nameEn?: string;
    status?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
    priceMinor?: number;
    sku?: string;
    stock?: { branchId: string; onHand: number };
    category?: string;
  },
) {
  const product = await db.one<{ id: string }>(
    `INSERT INTO products(business_id, name_en, name_ar, description_en, category, status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [opts.businessId, opts.nameEn ?? 'Khalas dates 1kg (synthetic)', 'تمر خلاص', 'Synthetic product', opts.category ?? 'DATES', opts.status ?? 'ACTIVE'],
  );
  const variant = await db.one<{ id: string }>(
    `INSERT INTO product_variants(business_id, product_id, sku, label, price_minor) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [opts.businessId, product.id, opts.sku ?? `SKU-${randomUUID().slice(0, 8)}`, '1 kg box', opts.priceMinor ?? 4500],
  );
  let inventoryId: string | undefined;
  if (opts.stock) inventoryId = (await setStock(db, { businessId: opts.businessId, branchId: opts.stock.branchId, variantId: variant.id, onHand: opts.stock.onHand })).id;
  return { productId: product.id, variantId: variant.id, inventoryId };
}

export async function setStock(db: Db, opts: { businessId: string; branchId: string; variantId: string; onHand: number }) {
  return db.one<{ id: string }>(
    `INSERT INTO inventory_balances(business_id, branch_id, variant_id, on_hand) VALUES ($1,$2,$3,$4)
     ON CONFLICT (branch_id, variant_id) DO UPDATE SET on_hand = EXCLUDED.on_hand, version = inventory_balances.version + 1, updated_at = now()
     RETURNING id`,
    [opts.businessId, opts.branchId, opts.variantId, opts.onHand],
  );
}
