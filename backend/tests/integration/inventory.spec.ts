import { createTestApp, TestApp } from '../support/harness';
import { addMember, createBranch, createMerchantWorld, createUser } from '../support/factories/identity';
import { createProduct, setStock } from '../support/factories/catalog';
import { createCheckoutWithLines, setCheckoutStatus } from '../support/factories/commerce-fixtures';
import { INVENTORY_EXPIRE_HOLDS_JOB, InventoryService } from '../../src/features/inventory/inventory.service';

describe('BE-007 inventory, holds and movements', () => {
  let t: TestApp;
  let inventory: InventoryService;
  beforeAll(async () => {
    t = await createTestApp();
    inventory = t.app.get(InventoryService);
  });
  afterAll(() => t.close());

  const balance = (inventoryId: string) =>
    t.db.one<{ on_hand: number; reserved: number }>(`SELECT on_hand, reserved FROM inventory_balances WHERE id = $1`, [inventoryId]);
  const reservations = (checkoutId: string) =>
    t.db.query<{ status: string; quantity: number }>(`SELECT status, quantity FROM inventory_reservations WHERE checkout_id = $1`, [checkoutId]);

  async function world(onHand = 10) {
    const w = await createMerchantWorld(t.db);
    const p = await createProduct(t.db, { businessId: w.businessId, stock: { branchId: w.branchId, onHand } });
    return { ...w, variantId: p.variantId, productId: p.productId, inventoryId: p.inventoryId! };
  }

  async function hold(w: Awaited<ReturnType<typeof world>>, quantity: number, opts: { expiresAt?: Date; status?: 'OPEN' | 'DRAFT' } = {}) {
    const c = await createCheckoutWithLines(t.db, {
      regionId: w.regionId,
      businessId: w.businessId,
      branchId: w.branchId,
      status: opts.status ?? 'OPEN',
      lines: [{ variantId: w.variantId, quantity }],
    });
    const res = await t.db.transaction(() =>
      inventory.holdForCheckout({
        businessId: w.businessId,
        checkoutId: c.checkoutId,
        expiresAt: opts.expiresAt ?? new Date(Date.now() + 10 * 60_000),
        lines: [{ checkoutLineId: c.lineIds[0], branchId: w.branchId, variantId: w.variantId, quantity }],
      }),
    );
    return { ...c, res };
  }

  describe('adjustInventory / getInventory', () => {
    it('records reasoned, append-only adjustments and returns authoritative stock', async () => {
      const w = await createMerchantWorld(t.db);
      const p = await createProduct(t.db, { businessId: w.businessId });
      const owner = await t.client().actAs(w.owner.id);
      const first = await owner.post(
        `/v1/businesses/${w.businessId}/inventory/adjustments`,
        { variantId: p.variantId, branchId: w.branchId, quantityDelta: 12, reason: 'Opening count' },
        { idempotencyKey: true },
      );
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({ variantId: p.variantId, branchId: w.branchId, onHand: 12, reserved: 0, available: 12 });
      const second = await owner.post(
        `/v1/businesses/${w.businessId}/inventory/adjustments`,
        { variantId: p.variantId, branchId: w.branchId, quantityDelta: -2, reason: 'Two boxes damaged' },
        { idempotencyKey: true },
      );
      expect(second.body.data).toMatchObject({ onHand: 10, available: 10 });
      expect(second.body.data.version).toBeGreaterThan(first.body.data.version);
      const movements = await t.db.query(
        `SELECT m.kind, m.quantity_delta, m.reason, m.actor_user_id FROM inventory_movements m
           JOIN inventory_balances b ON b.id = m.inventory_id WHERE b.variant_id = $1 ORDER BY m.created_at`,
        [p.variantId],
      );
      expect(movements).toEqual([
        { kind: 'INITIAL', quantity_delta: 12, reason: 'Opening count', actor_user_id: w.owner.id },
        { kind: 'ADJUSTMENT', quantity_delta: -2, reason: 'Two boxes damaged', actor_user_id: w.owner.id },
      ]);
      const list = await owner.get(`/v1/businesses/${w.businessId}/inventory`);
      expect(list.status).toBe(200);
      expect(list.body).toEqual({ data: [{ variantId: p.variantId, branchId: w.branchId, onHand: 10, reserved: 0, available: 10, version: second.body.data.version }], page: { nextCursor: null } });
    });

    it('validates input: reason required, non-zero integer delta, no unknown fields, no negative stock', async () => {
      const w = await world(3);
      const owner = await t.client().actAs(w.owner.id);
      const url = `/v1/businesses/${w.businessId}/inventory/adjustments`;
      const base = { variantId: w.variantId, branchId: w.branchId };
      for (const body of [
        { ...base, quantityDelta: 1 },
        { ...base, quantityDelta: 1, reason: 'x' },
        { ...base, quantityDelta: 0, reason: 'nothing' },
        { ...base, quantityDelta: 1.5, reason: 'half box' },
        { ...base, quantityDelta: 1, reason: 'recount', onHand: 99 },
      ]) {
        const res = await owner.post(url, body, { idempotencyKey: true });
        expect(res.status).toBe(400);
      }
      expect((await owner.post(url, { ...base, quantityDelta: 1, reason: 'no key' })).status).toBe(400);
      const negative = await owner.post(url, { ...base, quantityDelta: -4, reason: 'over-count' }, { idempotencyKey: true });
      expect(negative.status).toBe(409);
      expect(negative.body.error.code).toBe('STOCK_CHANGED');
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 3, reserved: 0 });
    });

    it('replays a duplicate adjustment instead of applying it twice', async () => {
      const w = await world(5);
      const owner = await t.client().actAs(w.owner.id);
      const body = { variantId: w.variantId, branchId: w.branchId, quantityDelta: 4, reason: 'Delivery received' };
      const url = `/v1/businesses/${w.businessId}/inventory/adjustments`;
      const a = await owner.post(url, body, { idempotencyKey: 'adjust-key-0001' });
      const b = await owner.post(url, body, { idempotencyKey: 'adjust-key-0001' });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      expect(b.headers['idempotent-replayed']).toBe('true');
      expect(b.body).toEqual(a.body);
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 9, reserved: 0 });
    });

    it('cannot reduce on-hand stock below quantities reserved by open checkouts', async () => {
      const w = await world(10);
      await hold(w, 6);
      const owner = await t.client().actAs(w.owner.id);
      const url = `/v1/businesses/${w.businessId}/inventory/adjustments`;
      const blocked = await owner.post(url, { variantId: w.variantId, branchId: w.branchId, quantityDelta: -5, reason: 'shrinkage' }, { idempotencyKey: true });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.details[0]).toMatchObject({ onHand: 10, reserved: 6, available: 4 });
      const allowed = await owner.post(url, { variantId: w.variantId, branchId: w.branchId, quantityDelta: -4, reason: 'shrinkage' }, { idempotencyKey: true });
      expect(allowed.status).toBe(201);
      expect(allowed.body.data).toMatchObject({ onHand: 6, reserved: 6, available: 0 });
    });

    it('enforces permission, branch scope and tenant isolation', async () => {
      const w = await world(5);
      const other = await createMerchantWorld(t.db, { regionId: w.regionId });
      const secondBranch = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Second stall' });
      await setStock(t.db, { businessId: w.businessId, branchId: secondBranch.id, variantId: w.variantId, onHand: 7 });
      const url = `/v1/businesses/${w.businessId}/inventory/adjustments`;
      const body = (branchId: string) => ({ variantId: w.variantId, branchId, quantityDelta: 1, reason: 'recount' });

      const plainStaff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: plainStaff.id, role: 'STAFF', branchIds: [w.branchId] });
      const plain = await t.client().actAs(plainStaff.id);
      expect((await plain.post(url, body(w.branchId), { idempotencyKey: true })).status).toBe(403);

      const scopedStaff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: scopedStaff.id, role: 'STAFF', permissions: ['inventory.adjust'], branchIds: [w.branchId] });
      const scoped = await t.client().actAs(scopedStaff.id);
      expect((await scoped.post(url, body(w.branchId), { idempotencyKey: true })).status).toBe(201);
      const otherBranch = await scoped.post(url, body(secondBranch.id), { idempotencyKey: true });
      expect(otherBranch.status).toBe(403);
      // Branch-limited reads only show the member's branches.
      const visible = await scoped.get(`/v1/businesses/${w.businessId}/inventory`);
      expect(visible.body.data.map((r: { branchId: string }) => r.branchId)).toEqual([w.branchId]);
      expect((await scoped.get(`/v1/businesses/${w.businessId}/inventory?branchId=${secondBranch.id}`)).status).toBe(403);

      const stranger = await t.client().actAs(other.owner.id);
      expect((await stranger.post(url, body(w.branchId), { idempotencyKey: true })).status).toBe(404);
      expect((await stranger.get(`/v1/businesses/${w.businessId}/inventory`)).status).toBe(404);
      // A variant of another business cannot be stocked here.
      const foreign = await createProduct(t.db, { businessId: other.businessId });
      const cross = await t.client().actAs(w.owner.id);
      const res = await cross.post(url, { variantId: foreign.variantId, branchId: w.branchId, quantityDelta: 1, reason: 'recount' }, { idempotencyKey: true });
      expect(res.status).toBe(404);
      expect((await t.client().get(`/v1/businesses/${w.businessId}/inventory`)).status).toBe(401);
    });

    it('keeps movements append-only at the database level', async () => {
      const w = await world(2);
      const owner = await t.client().actAs(w.owner.id);
      await owner.post(`/v1/businesses/${w.businessId}/inventory/adjustments`, { variantId: w.variantId, branchId: w.branchId, quantityDelta: 1, reason: 'recount' }, { idempotencyKey: true });
      await expect(t.db.exec(`UPDATE inventory_movements SET quantity_delta = 100`)).rejects.toThrow(/append-only/);
      await expect(t.db.exec(`DELETE FROM inventory_movements`)).rejects.toThrow(/append-only/);
    });
  });

  describe('holds, release, consumption and expiry', () => {
    it('two buyers racing for the last items: available never goes negative (T-008)', async () => {
      const w = await world(3);
      const checkouts = await Promise.all(
        Array.from({ length: 8 }, () =>
          createCheckoutWithLines(t.db, { regionId: w.regionId, businessId: w.businessId, branchId: w.branchId, lines: [{ variantId: w.variantId, quantity: 1 }] }),
        ),
      );
      const outcomes = await Promise.allSettled(
        checkouts.map((c) =>
          t.db.transaction(() =>
            inventory.holdForCheckout({
              businessId: w.businessId,
              checkoutId: c.checkoutId,
              expiresAt: new Date(Date.now() + 600_000),
              lines: [{ checkoutLineId: c.lineIds[0], branchId: w.branchId, variantId: w.variantId, quantity: 1 }],
            }),
          ),
        ),
      );
      const ok = outcomes.filter((o) => o.status === 'fulfilled');
      const failed = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');
      expect(ok).toHaveLength(3);
      expect(failed).toHaveLength(5);
      for (const f of failed) expect(f.reason).toMatchObject({ status: 409, code: 'STOCK_CHANGED', details: [{ variantId: w.variantId, branchId: w.branchId, available: 0 }] });
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 3, reserved: 3 });
      const held = await t.db.one(`SELECT count(*)::int n FROM inventory_reservations WHERE inventory_id = $1 AND status = 'HELD'`, [w.inventoryId]);
      expect(held.n).toBe(3);
    });

    it('locks multi-line baskets in deterministic order (no deadlock) and reserves atomically', async () => {
      const w = await createMerchantWorld(t.db);
      const a = await createProduct(t.db, { businessId: w.businessId, stock: { branchId: w.branchId, onHand: 20 } });
      const b = await createProduct(t.db, { businessId: w.businessId, stock: { branchId: w.branchId, onHand: 20 } });
      const make = (first: string, second: string) =>
        createCheckoutWithLines(t.db, {
          regionId: w.regionId,
          businessId: w.businessId,
          branchId: w.branchId,
          lines: [
            { variantId: first, quantity: 1 },
            { variantId: second, quantity: 1 },
          ],
        });
      const baskets = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? make(a.variantId, b.variantId) : make(b.variantId, a.variantId))));
      await Promise.all(
        baskets.map((c, i) =>
          t.db.transaction(() =>
            inventory.holdForCheckout({
              businessId: w.businessId,
              checkoutId: c.checkoutId,
              expiresAt: new Date(Date.now() + 600_000),
              lines: [
                { checkoutLineId: c.lineIds[0], branchId: w.branchId, variantId: i % 2 ? a.variantId : b.variantId, quantity: 1 },
                { checkoutLineId: c.lineIds[1], branchId: w.branchId, variantId: i % 2 ? b.variantId : a.variantId, quantity: 1 },
              ],
            }),
          ),
        ),
      );
      expect(await balance(a.inventoryId!)).toEqual({ on_hand: 20, reserved: 10 });
      expect(await balance(b.inventoryId!)).toEqual({ on_hand: 20, reserved: 10 });

      // One short line fails the whole basket: nothing is reserved.
      const c = await make(a.variantId, b.variantId);
      await expect(
        inventory.holdForCheckout({
          businessId: w.businessId,
          checkoutId: c.checkoutId,
          expiresAt: new Date(Date.now() + 600_000),
          lines: [
            { checkoutLineId: c.lineIds[0], branchId: w.branchId, variantId: a.variantId, quantity: 1 },
            { checkoutLineId: c.lineIds[1], branchId: w.branchId, variantId: b.variantId, quantity: 11 },
          ],
        }),
      ).rejects.toMatchObject({ status: 409, code: 'STOCK_CHANGED', details: [{ variantId: b.variantId, branchId: w.branchId, available: 10 }] });
      expect(await balance(a.inventoryId!)).toEqual({ on_hand: 20, reserved: 10 });
    });

    it('treats a missing balance row as zero available and rejects non-positive quantities', async () => {
      const w = await createMerchantWorld(t.db);
      const p = await createProduct(t.db, { businessId: w.businessId });
      const c = await createCheckoutWithLines(t.db, { regionId: w.regionId, businessId: w.businessId, branchId: w.branchId, lines: [{ variantId: p.variantId, quantity: 1 }] });
      const line = { checkoutLineId: c.lineIds[0], branchId: w.branchId, variantId: p.variantId };
      await expect(
        inventory.holdForCheckout({ businessId: w.businessId, checkoutId: c.checkoutId, expiresAt: new Date(Date.now() + 1000), lines: [{ ...line, quantity: 1 }] }),
      ).rejects.toMatchObject({ code: 'STOCK_CHANGED', details: [{ variantId: p.variantId, branchId: w.branchId, available: 0 }] });
      await expect(
        inventory.holdForCheckout({ businessId: w.businessId, checkoutId: c.checkoutId, expiresAt: new Date(Date.now() + 1000), lines: [{ ...line, quantity: 0 }] }),
      ).rejects.toMatchObject({ status: 400 });
      // Another business's stock is invisible to this business's holds.
      const other = await world(50);
      const c2 = await createCheckoutWithLines(t.db, { regionId: w.regionId, businessId: w.businessId, branchId: w.branchId, lines: [{ variantId: p.variantId, quantity: 1 }] });
      await expect(
        inventory.holdForCheckout({
          businessId: w.businessId,
          checkoutId: c2.checkoutId,
          expiresAt: new Date(Date.now() + 1000),
          lines: [{ checkoutLineId: c2.lineIds[0], branchId: other.branchId, variantId: other.variantId, quantity: 1 }],
        }),
      ).rejects.toMatchObject({ code: 'STOCK_CHANGED' });
    });

    it('release is idempotent and restores availability once', async () => {
      const w = await world(5);
      const h = await hold(w, 2);
      expect(h.res).toHaveLength(1);
      expect(h.res[0]).toMatchObject({ checkoutLineId: h.lineIds[0], inventoryId: w.inventoryId });
      const [first, second] = await Promise.all([inventory.releaseForCheckout(h.checkoutId, 'RELEASED'), inventory.releaseForCheckout(h.checkoutId, 'RELEASED')]);
      expect(first + second).toBe(1);
      expect(await inventory.releaseForCheckout(h.checkoutId, 'RELEASED')).toBe(0);
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 5, reserved: 0 });
      expect(await reservations(h.checkoutId)).toEqual([{ status: 'RELEASED', quantity: 2 }]);
    });

    it('consumption decrements stock exactly once with a SALE movement, and never consumes released stock', async () => {
      const w = await world(5);
      const h = await hold(w, 2);
      await Promise.all([inventory.consumeForCheckout(h.checkoutId, w.owner.id), inventory.consumeForCheckout(h.checkoutId, w.owner.id)]);
      await inventory.consumeForCheckout(h.checkoutId, w.owner.id);
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 3, reserved: 0 });
      const sale = await t.db.query(`SELECT kind, quantity_delta, source_key FROM inventory_movements WHERE inventory_id = $1 AND kind = 'SALE'`, [w.inventoryId]);
      expect(sale).toEqual([{ kind: 'SALE', quantity_delta: -2, source_key: `sale:${h.res[0].reservationId}` }]);
      expect(await inventory.releaseForCheckout(h.checkoutId, 'RELEASED')).toBe(0);

      const late = await hold(w, 1);
      await inventory.releaseForCheckout(late.checkoutId, 'EXPIRED');
      await expect(inventory.consumeForCheckout(late.checkoutId, null)).rejects.toMatchObject({ status: 409, code: 'RESERVATION_RELEASED' });
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 3, reserved: 0 });
      // Stock and movement totals reconcile.
      const sum = await t.db.one(`SELECT COALESCE(sum(quantity_delta),0)::int s FROM inventory_movements WHERE inventory_id = $1`, [w.inventoryId]);
      expect(sum.s).toBe(-2); // the fixture seeded 5 directly; the movement ledger records only the sale
    });

    it('expiry job releases expired unpaid holds once and never payment-in-flight or paid holds', async () => {
      const w = await world(20);
      const past = new Date(Date.now() - 60_000);
      const open = await hold(w, 1, { expiresAt: past });
      const draft = await hold(w, 1, { expiresAt: past, status: 'DRAFT' });
      const pending = await hold(w, 2, { expiresAt: past });
      await setCheckoutStatus(t.db, pending.checkoutId, 'PAYMENT_PENDING');
      const paid = await hold(w, 3, { expiresAt: past });
      await setCheckoutStatus(t.db, paid.checkoutId, 'PAID');
      const cancelled = await hold(w, 1, { expiresAt: past });
      await setCheckoutStatus(t.db, cancelled.checkoutId, 'CANCELLED');
      const fresh = await hold(w, 4);
      const extended = await hold(w, 1, { expiresAt: past });
      await inventory.extendHolds(extended.checkoutId, new Date(Date.now() + 20 * 60_000));
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 20, reserved: 13 });

      expect(await t.jobs.runNow(INVENTORY_EXPIRE_HOLDS_JOB)).toBe(true);
      expect(await t.jobs.runNow(INVENTORY_EXPIRE_HOLDS_JOB)).toBe(true); // second run (worker restart) changes nothing
      for (const c of [open, draft, cancelled]) expect(await reservations(c.checkoutId)).toEqual([expect.objectContaining({ status: 'EXPIRED' })]);
      for (const c of [pending, paid, fresh, extended]) expect(await reservations(c.checkoutId)).toEqual([expect.objectContaining({ status: 'HELD' })]);
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 20, reserved: 10 });

      // extendHolds never shortens an existing hold.
      await inventory.extendHolds(extended.checkoutId, past);
      const exp = await t.db.one(`SELECT expires_at FROM inventory_reservations WHERE checkout_id = $1`, [extended.checkoutId]);
      expect(new Date(exp.expires_at).getTime()).toBeGreaterThan(Date.now() + 19 * 60_000);
    });

    it('restock is idempotent by source key and availability reports per-branch stock', async () => {
      const w = await world(4);
      await hold(w, 1);
      const input = { businessId: w.businessId, branchId: w.branchId, variantId: w.variantId, quantity: 2, sourceKey: 'refund:r-1:line-1', reason: 'Unopened return', actorUserId: null };
      await inventory.restock(input);
      await inventory.restock(input);
      expect(await balance(w.inventoryId)).toEqual({ on_hand: 6, reserved: 1 });
      const p2 = await createProduct(t.db, { businessId: w.businessId });
      const map = await inventory.availability(w.businessId, w.branchId, [w.variantId, p2.variantId]);
      expect(map.get(w.variantId)).toEqual({ onHand: 6, reserved: 1, available: 5 });
      expect(map.get(p2.variantId)).toEqual({ onHand: 0, reserved: 0, available: 0 });
      const movements = await t.db.query(`SELECT kind, quantity_delta FROM inventory_movements WHERE source_key = 'refund:r-1:line-1'`);
      expect(movements).toEqual([{ kind: 'RETURN', quantity_delta: 2 }]);
    });
  });
});
