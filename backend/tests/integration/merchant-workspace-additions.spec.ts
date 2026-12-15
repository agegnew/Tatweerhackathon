import { createTestApp, TestApp } from '../support/harness';
import { addMember, BusinessStatus, createBranch, createMerchantWorld, createUser } from '../support/factories/identity';
import { createProduct } from '../support/factories/catalog';
import { createMediaAsset } from '../support/factories/media';
import { addEmailIdentity } from '../support/factories/notifications';
import { addException, dubaiDate } from '../support/factories/discovery';
import { publishModerationDecision } from '../support/factories/orders-fixtures';
import { contractProblems } from '../support/contract';
import { ProductsService } from '../../src/features/products/products.service';

/**
 * backend-A additions for the merchant workspace (specs/_backend-additions.md, biz-core gaps):
 * A11 product moderation and publish rule, G2 member identity, G3 invitation details, G6 evidence check,
 * G7 branch special days list/remove.
 */
describe('Merchant workspace additions (A11, G2, G3, G6, G7)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function merchant(status?: BusinessStatus) {
    const w = await createMerchantWorld(t.db, { status });
    return { ...w, client: await t.client().actAs(w.owner.id) };
  }

  describe('A11 catalog moderation and publishing rule', () => {
    it('a HIDE decision removes the product from public reads; the merchant sees why; RESTORE brings it back', async () => {
      const w = await merchant();
      const p = await createProduct(t.db, { businessId: w.businessId, nameEn: 'Moderated dates (synthetic)' });
      const anon = t.client();
      expect((await anon.get(`/v1/products/${p.productId}`)).status).toBe(200);
      expect((await anon.get(`/v1/businesses/${w.businessId}/products`)).body.data).toHaveLength(1);
      const byCategory = async () =>
        ((await anon.get(`/v1/businesses?regionId=${w.regionId}&category=dates`)).body.data as Array<{ id: string }>).map((b) => b.id);
      expect(await byCategory()).toContain(w.businessId);

      // A decision for another region never applies; DISMISS changes nothing.
      const elsewhere = await merchant();
      await publishModerationDecision(t, { resourceType: 'PRODUCT', resourceId: p.productId, decision: 'HIDE', regionId: elsewhere.regionId });
      await publishModerationDecision(t, { resourceType: 'PRODUCT', resourceId: p.productId, decision: 'DISMISS', regionId: w.regionId });
      await t.drainOutbox();
      expect((await anon.get(`/v1/products/${p.productId}`)).status).toBe(200);

      const reportId = crypto.randomUUID();
      await publishModerationDecision(t, { resourceType: 'PRODUCT', resourceId: p.productId, decision: 'HIDE', regionId: w.regionId, reportId });
      await t.drainOutbox();
      expect((await anon.get(`/v1/products/${p.productId}`)).status).toBe(404);
      expect((await anon.get(`/v1/businesses/${w.businessId}/products`)).body.data).toEqual([]);
      // ...and it cannot be bought: quoting sees the option as not sellable.
      const service = t.app.get(ProductsService);
      expect(await service.getSellableVariants(w.businessId, [p.variantId])).toEqual([
        expect.objectContaining({ variantId: p.variantId, active: false, moderationHidden: true, productStatus: 'ACTIVE' }),
      ]);
      const managed = await w.client.get(`/v1/businesses/${w.businessId}/catalog/${p.productId}`);
      expect(managed.status).toBe(200);
      expect(managed.body.data).toMatchObject({ status: 'ACTIVE', moderation: { hidden: true, reason: `Hidden by moderation decision (report ${reportId})` } });
      expect(contractProblems('Product', managed.body.data)).toEqual([]);
      // Moderation is an overlay: the merchant's own edit (even re-saving as ACTIVE) does not lift it.
      const edit = await w.client.patch(
        `/v1/businesses/${w.businessId}/products/${p.productId}`,
        { name: { en: 'Moderated dates (synthetic)' }, category: 'DATES', status: 'ACTIVE' },
        { ifMatch: managed.body.data.version },
      );
      expect(edit.status).toBe(200);
      expect(edit.body.data.moderation).toMatchObject({ hidden: true });
      expect((await anon.get(`/v1/products/${p.productId}`)).status).toBe(404);
      // A hidden product is not a discovery category match either.
      expect(await byCategory()).not.toContain(w.businessId);

      // An older decision delivered late does not override a newer one.
      await service.applyModerationDecision({
        id: crypto.randomUUID(),
        type: 'moderation.decided',
        aggregateType: 'moderation_report',
        aggregateId: crypto.randomUUID(),
        aggregateVersion: 1,
        occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
        payload: { resourceType: 'PRODUCT', resourceId: p.productId, decision: 'RESTORE', regionId: w.regionId },
      } as never);
      expect((await anon.get(`/v1/products/${p.productId}`)).status).toBe(404);

      await publishModerationDecision(t, { resourceType: 'PRODUCT', resourceId: p.productId, decision: 'RESTORE', regionId: w.regionId });
      await t.drainOutbox();
      expect((await anon.get(`/v1/products/${p.productId}`)).status).toBe(200);
      expect((await w.client.get(`/v1/businesses/${w.businessId}/catalog/${p.productId}`)).body.data.moderation).toBeNull();
      expect(await service.getSellableVariants(w.businessId, [p.variantId])).toEqual([expect.objectContaining({ active: true, moderationHidden: false })]);
    });

    it('publishing needs at least one active price option (422 NO_ACTIVE_VARIANTS)', async () => {
      const w = await merchant();
      const body = { name: { en: 'Saffron (synthetic)' }, category: 'SPICES' };
      const created = await w.client.post(`/v1/businesses/${w.businessId}/products`, body, { idempotencyKey: true });
      expect(created.status).toBe(201);
      expect(created.body.data.moderation).toBeNull();
      const id = created.body.data.id;
      const variant = await w.client.post(
        `/v1/businesses/${w.businessId}/products/${id}/variants`,
        { sku: `SAF-${crypto.randomUUID().slice(0, 6)}`, label: '5 g', priceMinor: 2500, currency: 'AED', unit: 'jar', active: false },
        { idempotencyKey: true },
      );
      expect(variant.status).toBe(201);
      const refused = await w.client.patch(`/v1/businesses/${w.businessId}/products/${id}`, { ...body, status: 'ACTIVE' }, { ifMatch: 1 });
      expect(refused.status).toBe(422);
      expect(refused.body.error).toMatchObject({ code: 'NO_ACTIVE_VARIANTS', details: [{ field: 'status' }] });
      const v = variant.body.data;
      expect(
        (await w.client.patch(`/v1/businesses/${w.businessId}/variants/${v.id}`, { sku: v.sku, label: '5 g', priceMinor: 2500, currency: 'AED', unit: 'jar', active: true }, { ifMatch: v.version }))
          .status,
      ).toBe(200);
      const current = (await w.client.get(`/v1/businesses/${w.businessId}/catalog/${id}`)).body.data.version;
      const ok = await w.client.patch(`/v1/businesses/${w.businessId}/products/${id}`, { ...body, status: 'ACTIVE' }, { ifMatch: current });
      expect(ok.status).toBe(200);
      expect(ok.body.data.status).toBe('ACTIVE');
    });
  });

  describe('G2 team list shows who each member is, masked', () => {
    it('adds display name and a masked contact (email preferred) without exposing the full identifier', async () => {
      const w = await merchant();
      const manager = await createUser(t.db, { displayName: 'Mariam (synthetic)' });
      const email = await addEmailIdentity(t.db, manager.id, 'mariam.helper@example.test');
      await addMember(t.db, { businessId: w.businessId, userId: manager.id, role: 'MANAGER', allBranches: true });
      const res = await w.client.get(`/v1/businesses/${w.businessId}/memberships`);
      expect(res.status).toBe(200);
      for (const m of res.body.data) expect(contractProblems('Membership', m)).toEqual([]);
      const [owner, mgr] = res.body.data;
      expect(owner.member).toEqual({ displayName: 'Owner (synthetic)', contactHint: `${w.owner.phone.slice(0, 6)}•••${w.owner.phone.slice(-4)}` });
      expect(mgr.member).toEqual({ displayName: 'Mariam (synthetic)', contactHint: 'ma•••@example.test' });
      const raw = JSON.stringify(res.body);
      expect(raw).not.toContain(email);
      expect(raw).not.toContain(manager.phone);
      expect(raw).not.toContain(w.owner.phone);
    });
  });

  describe('G3 pending invitations show what they grant', () => {
    it('lists role, effective permissions, branch scope, masked destination and creation time', async () => {
      const w = await merchant();
      const invitee = await createUser(t.db);
      const sent = await w.client.post(
        `/v1/businesses/${w.businessId}/invitations`,
        { identifier: invitee.phone, role: 'STAFF', permissions: ['orders.read'], branchIds: [w.branchId], allBranches: false },
        { idempotencyKey: true },
      );
      expect(sent.status).toBe(201);
      const list = await w.client.get(`/v1/businesses/${w.businessId}/invitations`);
      expect(list.status).toBe(200);
      expect(list.body.data).toHaveLength(1);
      const inv = list.body.data[0];
      expect(contractProblems('Invitation', inv)).toEqual([]);
      expect(inv).toMatchObject({
        id: sent.body.data.id,
        status: 'PENDING',
        role: 'STAFF',
        allBranches: false,
        branchIds: [w.branchId],
        destinationHint: `${invitee.phone.slice(0, 6)}•••${invitee.phone.slice(-4)}`,
        createdAt: expect.any(String),
      });
      expect(inv.permissions).toEqual(expect.arrayContaining(['orders.read', 'business.read']));
      expect(JSON.stringify(list.body)).not.toContain(invitee.phone);
    });
  });

  describe('G6 verification evidence', () => {
    it('requires at least one validated upload of this business', async () => {
      const w = await merchant('DRAFT');
      const other = await merchant('DRAFT');
      const url = `/v1/businesses/${w.businessId}/submit-verification`;
      const submit = (evidenceMediaIds: string[]) => w.client.post(url, { evidenceMediaIds, producerType: 'HOME_PRODUCER' }, { idempotencyKey: true });

      const none = await submit([]);
      expect(none.status).toBe(422);
      expect(none.body.error).toMatchObject({ code: 'EVIDENCE_NOT_AVAILABLE', details: [{ field: 'evidenceMediaIds', reason: 'REQUIRED' }] });
      const own = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, kind: 'DOCUMENT' });
      const foreign = await createMediaAsset(t.db, { businessId: other.businessId, regionId: other.regionId, uploadedBy: other.owner.id, kind: 'DOCUMENT' });
      const processing = await createMediaAsset(t.db, { businessId: w.businessId, regionId: w.regionId, uploadedBy: w.owner.id, kind: 'DOCUMENT', status: 'PROCESSING' });
      for (const bad of [foreign.id, processing.id, crypto.randomUUID()]) {
        const res = await submit([own.id, bad]);
        expect(res.status).toBe(422);
        expect(res.body.error).toMatchObject({ code: 'EVIDENCE_NOT_AVAILABLE', details: [{ field: 'evidenceMediaIds', assetId: bad }] });
      }
      expect((await t.db.one(`SELECT status FROM businesses WHERE id = $1`, [w.businessId])).status).toBe('DRAFT');
      const good = await submit([own.id]);
      expect(good.status).toBe(201);
      expect(good.body.data).toMatchObject({ status: 'PENDING_REVIEW', logo: null, cover: null });
    });
  });

  describe('G7 branch special days', () => {
    it('lists upcoming special days soonest first and removes one (audited); past days stay history', async () => {
      const w = await merchant();
      const base = `/v1/businesses/${w.businessId}/branches/${w.branchId}/exceptions`;
      const set = (localDate: string, body: Record<string, unknown>) => w.client.post(base, { localDate, ...body }, { idempotencyKey: true });
      expect((await set(dubaiDate(3), { closed: true, intervals: [], reason: 'Family event' })).status).toBe(201);
      expect((await set(dubaiDate(1), { closed: false, intervals: [{ opensLocal: '16:00', closesLocal: '22:00', closesNextDay: false }] })).status).toBe(201);
      await addException(t.db, w.branchId, dubaiDate(-2), { closed: true });

      const res = await w.client.get(base);
      expect(res.status).toBe(200);
      expect(res.body.data.map((e: { localDate: string }) => e.localDate)).toEqual([dubaiDate(1), dubaiDate(3)]);
      for (const e of res.body.data) expect(contractProblems('BranchException', e)).toEqual([]);
      expect(res.body.data[0]).toMatchObject({
        branchId: w.branchId,
        closed: false,
        intervals: [{ opensLocal: '16:00', closesLocal: '22:00', closesNextDay: false }],
      });
      expect(res.body.data[1]).toMatchObject({ closed: true, intervals: [], reason: 'Family event' });
      const history = await w.client.get(`${base}?from=${dubaiDate(-7)}&limit=1`);
      expect(history.body.data.map((e: { localDate: string }) => e.localDate)).toEqual([dubaiDate(-2)]);
      const next = await w.client.get(`${base}?from=${dubaiDate(-7)}&limit=1&cursor=${encodeURIComponent(history.body.page.nextCursor)}`);
      expect(next.body.data.map((e: { localDate: string }) => e.localDate)).toEqual([dubaiDate(1)]);
      expect((await w.client.get(`${base}?from=tomorrow`)).status).toBe(400);
      expect((await w.client.get(`${base}?cursor=garbage`)).status).toBe(400);

      const removed = await w.client.delete(`${base}/${dubaiDate(3)}`);
      expect(removed.status).toBe(200);
      expect(removed.body).toEqual({ data: { accepted: true, reference: res.body.data[1].id } });
      expect((await w.client.get(base)).body.data.map((e: { localDate: string }) => e.localDate)).toEqual([dubaiDate(1)]);
      expect((await w.client.delete(`${base}/${dubaiDate(3)}`)).status).toBe(404);
      const past = await w.client.delete(`${base}/${dubaiDate(-2)}`);
      expect(past.status).toBe(422);
      expect(past.body.error.code).toBe('DATE_IN_PAST');
      expect((await w.client.delete(`${base}/not-a-date`)).status).toBe(400);
      const audit = await t.db.query(`SELECT action, detail FROM audit_events WHERE business_id = $1 AND action = 'branch.exception.removed'`, [w.businessId]);
      expect(audit).toEqual([{ action: 'branch.exception.removed', detail: expect.objectContaining({ localDate: dubaiDate(3), closed: true }) }]);

      // Scope: staff read but cannot remove; branches of other businesses and outsiders are 404.
      const staff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', branchIds: [w.branchId] });
      const sc = await t.client().actAs(staff.id);
      expect((await sc.get(base)).status).toBe(200);
      expect((await sc.delete(`${base}/${dubaiDate(1)}`)).status).toBe(403);
      const otherBranch = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Second stall' });
      expect((await sc.get(`/v1/businesses/${w.businessId}/branches/${otherBranch.id}/exceptions`)).status).toBe(403);
      const other = await merchant();
      expect((await w.client.get(`/v1/businesses/${w.businessId}/branches/${other.branchId}/exceptions`)).status).toBe(404);
      expect((await other.client.get(base)).status).toBe(404);
      expect((await t.client().get(base)).status).toBe(401);
    });
  });
});
