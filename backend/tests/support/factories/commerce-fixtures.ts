import { Db } from '../../../src/core/database/db';

export type CheckoutStatus = 'DRAFT' | 'OPEN' | 'PAYMENT_PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED';

/**
 * Minimal checkout + line rows for inventory hold tests. The checkout feature (another workstream) owns these
 * tables; tests insert them by SQL only to give reservations real foreign keys. Synthetic data only.
 */
export async function createCheckoutWithLines(
  db: Db,
  opts: {
    regionId: string;
    businessId: string;
    branchId: string;
    status?: CheckoutStatus;
    lines: Array<{ variantId: string; quantity: number; unitPriceMinor?: number; branchId?: string; snapshot?: Record<string, unknown> }>;
  },
) {
  const total = opts.lines.reduce((s, l) => s + (l.unitPriceMinor ?? 1000) * l.quantity, 0);
  const checkout = await db.one<{ id: string }>(
    `INSERT INTO checkouts(region_id, business_id, branch_id, source, status, total_minor, snapshot)
     VALUES ($1,$2,$3,'IN_STORE',$4,$5,'{}') RETURNING id`,
    [opts.regionId, opts.businessId, opts.branchId, opts.status ?? 'OPEN', total],
  );
  const lineIds: string[] = [];
  for (const l of opts.lines) {
    const price = l.unitPriceMinor ?? 1000;
    const line = await db.one<{ id: string }>(
      `INSERT INTO checkout_lines(checkout_id, business_id, branch_id, variant_id, quantity, unit_price_minor, paid_allocation_minor, snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [
        checkout.id,
        opts.businessId,
        l.branchId ?? opts.branchId,
        l.variantId,
        l.quantity,
        price,
        price * l.quantity,
        JSON.stringify(l.snapshot ?? { variantId: l.variantId, unitPriceMinor: price }),
      ],
    );
    lineIds.push(line.id);
  }
  return { checkoutId: checkout.id, lineIds };
}

export async function setCheckoutStatus(db: Db, checkoutId: string, status: CheckoutStatus) {
  await db.exec(`UPDATE checkouts SET status = $2, updated_at = now() WHERE id = $1`, [checkoutId, status]);
}
