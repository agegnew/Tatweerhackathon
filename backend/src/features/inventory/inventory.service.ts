import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { decodeCursor, paginate } from '../../core/http/pagination';
import { JobRegistry } from '../../core/jobs/job-registry';
import { Actor, requireUserId } from '../../core/security/actor';
import { AccessService, isUuid } from '../memberships/access.service';

export interface InventoryDto {
  variantId: string;
  branchId: string;
  onHand: number;
  reserved: number;
  available: number;
  version: number;
}

export interface HoldLine {
  checkoutLineId: string;
  branchId: string;
  variantId: string;
  quantity: number;
}

export interface HoldResult {
  reservationId: string;
  checkoutLineId: string;
  inventoryId: string;
}

export interface Availability {
  onHand: number;
  reserved: number;
  available: number;
}

export const INVENTORY_EXPIRE_HOLDS_JOB = 'inventory.expire-holds';
/** Checkout states in which an expired hold may be released by the worker (never PAYMENT_PENDING or PAID). */
const RELEASABLE_CHECKOUT_STATES = ['DRAFT', 'OPEN', 'CANCELLED', 'EXPIRED'];
const MAX_QUANTITY = 1_000_000;

interface LockedReservation {
  id: string;
  inventory_id: string;
  quantity: number;
}

interface BalanceRow {
  id: string;
  variant_id: string;
  branch_id: string;
  on_hand: number;
  reserved: number;
  version: number;
}

/**
 * Stock per branch/variant, append-only movements and expiring checkout reservations (BE-007,
 * 11-DATABASE-DESIGN §5). available = on_hand - reserved and can never go negative: every mutation locks
 * the affected inventory_balances rows in ascending id order (deterministic, deadlock-free) and the schema
 * enforces 0 <= reserved <= on_hand. All exported methods join the caller's ambient transaction.
 *
 * Cross-feature reads (documented): the expiry job reads and share-locks `checkouts` rows (owned by the
 * checkout feature) to decide whether a hold is releasable; it never writes them.
 */
@Injectable()
export class InventoryService implements OnModuleInit {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: INVENTORY_EXPIRE_HOLDS_JOB, intervalMs: 30_000, run: async () => void (await this.expireDueHolds()) });
  }

  // --------------------------------------------------------------------------------------------- HTTP

  /** getInventory — branch-scoped: members limited to some branches only see those branches. */
  async list(actor: Actor, businessId: string, query: { branchId?: string; cursor?: string; limit: number }) {
    const access = await this.access.requireBusiness(actor, businessId, 'inventory.read', { branchId: query.branchId });
    let branches: string[] | null = null;
    if (query.branchId) branches = [query.branchId];
    else if (!access.allBranches) branches = access.branchIds;
    const cursor = decodeCursor(query.cursor);
    if (cursor && !isUuid(cursor.id)) throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    const rows = await this.db.query<BalanceRow>(
      `SELECT id, variant_id, branch_id, on_hand, reserved, version FROM inventory_balances
        WHERE business_id = $1 AND ($2::uuid[] IS NULL OR branch_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR id > $3::uuid)
        ORDER BY id LIMIT $4`,
      [access.businessId, branches, cursor?.id ?? null, query.limit + 1],
    );
    const page = paginate(rows, query.limit, (r) => r.id);
    return { items: page.items.map((r) => toInventoryDto(r)), nextCursor: page.nextCursor };
  }

  /**
   * adjustInventory — reasoned, append-only stock correction. A reduction below the quantity reserved by
   * open checkouts is rejected (409 STOCK_CHANGED) instead of erasing those obligations.
   */
  async adjust(actor: Actor, businessId: string, input: { variantId: string; branchId: string; quantityDelta: number; reason: string }) {
    const userId = requireUserId(actor);
    const access = await this.access.requireBusiness(actor, businessId, 'inventory.adjust', { branchId: input.branchId });
    return this.db.transaction(async () => {
      const created = await this.ensureBalance(access.businessId, input.branchId, input.variantId);
      const row = await this.db.one<BalanceRow>(
        `SELECT id, variant_id, branch_id, on_hand, reserved, version FROM inventory_balances
          WHERE business_id = $1 AND branch_id = $2 AND variant_id = $3 FOR UPDATE`,
        [access.businessId, input.branchId, input.variantId],
      );
      const onHand = row.on_hand + input.quantityDelta;
      if (onHand < row.reserved) {
        throw Errors.conflict('STOCK_CHANGED', 'The adjustment would reduce stock below the quantity reserved by open checkouts', [
          {
            variantId: input.variantId,
            branchId: input.branchId,
            onHand: row.on_hand,
            reserved: row.reserved,
            available: row.on_hand - row.reserved,
          },
        ]);
      }
      if (onHand > MAX_QUANTITY) throw Errors.unprocessable('QUANTITY_OUT_OF_RANGE', `Stock on hand cannot exceed ${MAX_QUANTITY}`);
      const updated = await this.db.one<BalanceRow>(
        `UPDATE inventory_balances SET on_hand = $2, version = version + 1, updated_at = now() WHERE id = $1
         RETURNING id, variant_id, branch_id, on_hand, reserved, version`,
        [row.id, onHand],
      );
      await this.db.exec(
        `INSERT INTO inventory_movements(inventory_id, actor_user_id, kind, quantity_delta, source_key, reason)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [row.id, userId, created && input.quantityDelta > 0 ? 'INITIAL' : 'ADJUSTMENT', input.quantityDelta, `adjustment:${randomUUID()}`, input.reason],
      );
      return toInventoryDto(updated);
    });
  }

  // --------------------------------------------------------------------------------------------- sale loop contract

  /**
   * Locks inventory_balances rows in ascending id order; requires available >= requested (summed per
   * branch/variant); increments reserved and inserts one HELD reservation per checkout line.
   * A missing balance row means 0 available. Insufficient stock → 409 STOCK_CHANGED with
   * details [{ variantId, branchId, available }] and nothing is reserved.
   */
  async holdForCheckout(input: { businessId: string; checkoutId: string; expiresAt: Date; lines: HoldLine[] }): Promise<HoldResult[]> {
    if (!input.lines.length) return [];
    for (const l of [input.businessId, input.checkoutId, ...input.lines.flatMap((x) => [x.branchId, x.variantId, x.checkoutLineId])]) {
      if (!isUuid(l)) throw Errors.validation('Inventory hold identifiers must be UUIDs');
    }
    for (const l of input.lines) {
      if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > MAX_QUANTITY) {
        throw Errors.validation('Hold quantities must be positive integers', [{ field: 'quantity', checkoutLineId: l.checkoutLineId }]);
      }
    }
    return this.db.transaction(async () => {
      const groups = new Map<string, { branchId: string; variantId: string; quantity: number }>();
      for (const l of input.lines) {
        const key = `${l.branchId}:${l.variantId}`;
        const g = groups.get(key) ?? { branchId: l.branchId, variantId: l.variantId, quantity: 0 };
        g.quantity += l.quantity;
        groups.set(key, g);
      }
      const wanted = [...groups.values()];
      const rows = await this.db.query<{ id: string; branch_id: string; variant_id: string; on_hand: number; reserved: number }>(
        `SELECT ib.id, ib.branch_id, ib.variant_id, ib.on_hand, ib.reserved FROM inventory_balances ib
          WHERE ib.business_id = $1
            AND (ib.branch_id, ib.variant_id) IN (SELECT * FROM unnest($2::uuid[], $3::uuid[]))
          ORDER BY ib.id FOR UPDATE`,
        [input.businessId, wanted.map((w) => w.branchId), wanted.map((w) => w.variantId)],
      );
      const byKey = new Map(rows.map((r) => [`${r.branch_id}:${r.variant_id}`, r]));
      const shortages = wanted
        .map((w) => {
          const r = byKey.get(`${w.branchId}:${w.variantId}`);
          const available = r ? r.on_hand - r.reserved : 0;
          return { variantId: w.variantId, branchId: w.branchId, available: Math.max(0, available), requested: w.quantity };
        })
        .filter((s) => s.available < s.requested)
        .map(({ variantId, branchId, available }) => ({ variantId, branchId, available }));
      if (shortages.length) throw Errors.conflict('STOCK_CHANGED', 'Requested quantity is no longer available', shortages);

      for (const r of rows) {
        const g = groups.get(`${r.branch_id}:${r.variant_id}`)!;
        await this.db.exec(`UPDATE inventory_balances SET reserved = reserved + $2, version = version + 1, updated_at = now() WHERE id = $1`, [
          r.id,
          g.quantity,
        ]);
      }
      const results: HoldResult[] = [];
      for (const l of input.lines) {
        const inventoryId = byKey.get(`${l.branchId}:${l.variantId}`)!.id;
        const res = await this.db.one<{ id: string }>(
          `INSERT INTO inventory_reservations(checkout_id, checkout_line_id, inventory_id, quantity, status, expires_at)
           VALUES ($1,$2,$3,$4,'HELD',$5) RETURNING id`,
          [input.checkoutId, l.checkoutLineId, inventoryId, l.quantity, input.expiresAt],
        );
        results.push({ reservationId: res.id, checkoutLineId: l.checkoutLineId, inventoryId });
      }
      return results;
    });
  }

  /** HELD → RELEASED|EXPIRED and reserved -= quantity. Idempotent; returns the number of reservations released. */
  async releaseForCheckout(checkoutId: string, outcome: 'RELEASED' | 'EXPIRED'): Promise<number> {
    if (!isUuid(checkoutId)) return 0;
    return this.db.transaction(async () => {
      const held = await this.db.query<LockedReservation>(
        `SELECT id, inventory_id, quantity FROM inventory_reservations WHERE checkout_id = $1 AND status = 'HELD' ORDER BY id FOR UPDATE`,
        [checkoutId],
      );
      if (!held.length) return 0;
      await this.applyRelease(held, outcome);
      return held.length;
    });
  }

  /**
   * HELD → CONSUMED: reserved -= q and on_hand -= q, with one SALE movement per reservation keyed
   * `sale:<reservationId>`. Idempotent (a second call finds nothing HELD). If any reservation of the checkout
   * was already RELEASED/EXPIRED the stock is no longer guaranteed → 409 RESERVATION_RELEASED and nothing
   * changes (late success must go to reconciliation, never consume unheld stock — BR-024).
   */
  async consumeForCheckout(checkoutId: string, actorUserId: string | null): Promise<void> {
    if (!isUuid(checkoutId)) return;
    await this.db.transaction(async () => {
      const all = await this.db.query<LockedReservation & { status: string }>(
        `SELECT id, inventory_id, quantity, status FROM inventory_reservations WHERE checkout_id = $1 ORDER BY id FOR UPDATE`,
        [checkoutId],
      );
      if (all.some((r) => r.status === 'RELEASED' || r.status === 'EXPIRED')) {
        throw Errors.conflict('RESERVATION_RELEASED', 'The stock reservation for this checkout was already released');
      }
      const held = all.filter((r) => r.status === 'HELD');
      if (!held.length) return;
      const totals = sumByInventory(held);
      await this.lockBalances([...totals.keys()]);
      for (const [inventoryId, qty] of totals) {
        await this.db.exec(
          `UPDATE inventory_balances SET on_hand = on_hand - $2, reserved = reserved - $2, version = version + 1, updated_at = now()
            WHERE id = $1`,
          [inventoryId, qty],
        );
      }
      for (const r of held) {
        await this.db.exec(
          `INSERT INTO inventory_movements(inventory_id, actor_user_id, kind, quantity_delta, source_key, reason)
           VALUES ($1,$2,'SALE',$3,$4,$5) ON CONFLICT (source_key) DO NOTHING`,
          [r.inventory_id, actorUserId, -r.quantity, `sale:${r.id}`, `Checkout ${checkoutId} sale`],
        );
      }
      await this.db.exec(`UPDATE inventory_reservations SET status = 'CONSUMED', updated_at = now() WHERE id = ANY($1::uuid[])`, [
        held.map((r) => r.id),
      ]);
    });
  }

  /** Pushes expires_at of HELD reservations (never shortens). The caller enforces the 30-minute bound. */
  async extendHolds(checkoutId: string, expiresAt: Date): Promise<void> {
    if (!isUuid(checkoutId)) return;
    await this.db.exec(
      `UPDATE inventory_reservations SET expires_at = GREATEST(expires_at, $2), updated_at = now()
        WHERE checkout_id = $1 AND status = 'HELD'`,
      [checkoutId, expiresAt],
    );
  }

  /**
   * Condition-aware restock after a refund (the caller decides the goods are resellable): on_hand += quantity
   * with a RETURN movement under the caller's unique sourceKey. Repeating the same sourceKey is a no-op.
   */
  async restock(input: {
    businessId: string;
    branchId: string;
    variantId: string;
    quantity: number;
    sourceKey: string;
    reason: string;
    actorUserId: string | null;
  }): Promise<void> {
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_QUANTITY) {
      throw Errors.validation('Restock quantity must be a positive integer');
    }
    if (!input.sourceKey || input.sourceKey.length > 200) throw Errors.validation('Restock requires a source key');
    await this.db.transaction(async () => {
      await this.ensureBalance(input.businessId, input.branchId, input.variantId);
      const row = await this.db.one<{ id: string; on_hand: number }>(
        `SELECT id, on_hand FROM inventory_balances WHERE business_id = $1 AND branch_id = $2 AND variant_id = $3 FOR UPDATE`,
        [input.businessId, input.branchId, input.variantId],
      );
      const inserted = await this.db.query(
        `INSERT INTO inventory_movements(inventory_id, actor_user_id, kind, quantity_delta, source_key, reason)
         VALUES ($1,$2,'RETURN',$3,$4,$5) ON CONFLICT (source_key) DO NOTHING RETURNING id`,
        [row.id, input.actorUserId, input.quantity, input.sourceKey, input.reason || 'Refund restock'],
      );
      if (!inserted.length) return;
      if (row.on_hand + input.quantity > MAX_QUANTITY) throw Errors.unprocessable('QUANTITY_OUT_OF_RANGE', `Stock on hand cannot exceed ${MAX_QUANTITY}`);
      await this.db.exec(`UPDATE inventory_balances SET on_hand = on_hand + $2, version = version + 1, updated_at = now() WHERE id = $1`, [
        row.id,
        input.quantity,
      ]);
    });
  }

  /** onHand/reserved/available per requested variant at one branch (zeros when no balance row exists). */
  async availability(businessId: string, branchId: string, variantIds: string[]): Promise<Map<string, Availability>> {
    const ids = [...new Set(variantIds)].filter(isUuid);
    const out = new Map<string, Availability>();
    for (const id of ids) out.set(id, { onHand: 0, reserved: 0, available: 0 });
    if (!ids.length || !isUuid(businessId) || !isUuid(branchId)) return out;
    const rows = await this.db.query<{ variant_id: string; on_hand: number; reserved: number }>(
      `SELECT variant_id, on_hand, reserved FROM inventory_balances WHERE business_id = $1 AND branch_id = $2 AND variant_id = ANY($3::uuid[])`,
      [businessId, branchId, ids],
    );
    for (const r of rows) out.set(r.variant_id, { onHand: r.on_hand, reserved: r.reserved, available: Math.max(0, r.on_hand - r.reserved) });
    return out;
  }

  /** Sum of available stock per variant across branches (optionally only ACTIVE branches) for catalog projections. */
  async availableTotals(variantIds: string[], opts: { activeBranchesOnly: boolean }): Promise<Map<string, number>> {
    const ids = [...new Set(variantIds)].filter(isUuid);
    const out = new Map<string, number>();
    if (!ids.length) return out;
    const rows = await this.db.query<{ variant_id: string; available: number }>(
      `SELECT ib.variant_id, SUM(GREATEST(ib.on_hand - ib.reserved, 0))::int AS available
         FROM inventory_balances ib JOIN branches br ON br.id = ib.branch_id
        WHERE ib.variant_id = ANY($1::uuid[]) AND ($2::boolean = false OR br.status = 'ACTIVE')
        GROUP BY ib.variant_id`,
      [ids, opts.activeBranchesOnly],
    );
    for (const r of rows) out.set(r.variant_id, Math.min(MAX_QUANTITY, r.available));
    return out;
  }

  // --------------------------------------------------------------------------------------------- expiry job

  /**
   * Releases (as EXPIRED) HELD reservations past expires_at whose checkout is DRAFT/OPEN/CANCELLED/EXPIRED.
   * Each checkout is handled in its own transaction that first share-locks the checkout row, so a concurrent
   * transition to PAYMENT_PENDING/PAID either completes first (and the hold is kept) or waits for us.
   * Holds of payment-in-flight or paid checkouts are never released here.
   */
  async expireDueHolds(limit = 100): Promise<number> {
    const due = await this.db.query<{ checkout_id: string }>(
      `SELECT DISTINCT r.checkout_id FROM inventory_reservations r JOIN checkouts c ON c.id = r.checkout_id
        WHERE r.status = 'HELD' AND r.expires_at <= now() AND c.status = ANY($1::text[])
        LIMIT $2`,
      [RELEASABLE_CHECKOUT_STATES, limit],
    );
    let released = 0;
    for (const { checkout_id } of due) {
      released += await this.db.transaction(async () => {
        const checkout = await this.db.maybeOne<{ status: string }>(`SELECT status FROM checkouts WHERE id = $1 FOR SHARE`, [checkout_id]);
        if (!checkout || !RELEASABLE_CHECKOUT_STATES.includes(checkout.status)) return 0;
        const expired = await this.db.query<LockedReservation>(
          `SELECT id, inventory_id, quantity FROM inventory_reservations
            WHERE checkout_id = $1 AND status = 'HELD' AND expires_at <= now() ORDER BY id FOR UPDATE`,
          [checkout_id],
        );
        if (!expired.length) return 0;
        await this.applyRelease(expired, 'EXPIRED');
        return expired.length;
      });
    }
    return released;
  }

  // --------------------------------------------------------------------------------------------- internals

  private async applyRelease(reservations: LockedReservation[], outcome: 'RELEASED' | 'EXPIRED'): Promise<void> {
    const totals = sumByInventory(reservations);
    await this.lockBalances([...totals.keys()]);
    for (const [inventoryId, qty] of totals) {
      await this.db.exec(`UPDATE inventory_balances SET reserved = reserved - $2, version = version + 1, updated_at = now() WHERE id = $1`, [
        inventoryId,
        qty,
      ]);
    }
    await this.db.exec(`UPDATE inventory_reservations SET status = $2, updated_at = now() WHERE id = ANY($1::uuid[])`, [
      reservations.map((r) => r.id),
      outcome,
    ]);
  }

  private async lockBalances(ids: string[]): Promise<void> {
    if (!ids.length) return;
    await this.db.query(`SELECT id FROM inventory_balances WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [ids]);
  }

  /** Creates the balance row when missing. Returns true if created. Unknown/foreign variant or branch → 404. */
  private async ensureBalance(businessId: string, branchId: string, variantId: string): Promise<boolean> {
    try {
      const rows = await this.db.query(
        `INSERT INTO inventory_balances(business_id, branch_id, variant_id) VALUES ($1,$2,$3)
         ON CONFLICT (branch_id, variant_id) DO NOTHING RETURNING id`,
        [businessId, branchId, variantId],
      );
      return rows.length > 0;
    } catch (err) {
      if (pgCode(err) === '23503') throw Errors.notFound('Variant or branch not found');
      throw err;
    }
  }
}

function sumByInventory(rows: LockedReservation[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const r of [...rows].sort((a, b) => (a.inventory_id < b.inventory_id ? -1 : 1))) {
    totals.set(r.inventory_id, (totals.get(r.inventory_id) ?? 0) + r.quantity);
  }
  return totals;
}

export function toInventoryDto(r: { variant_id: string; branch_id: string; on_hand: number; reserved: number; version: number }): InventoryDto {
  return {
    variantId: r.variant_id,
    branchId: r.branch_id,
    onHand: r.on_hand,
    reserved: r.reserved,
    available: Math.max(0, r.on_hand - r.reserved),
    version: r.version,
  };
}

export function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; driverError?: { code?: string } };
  return e?.driverError?.code ?? e?.code;
}
