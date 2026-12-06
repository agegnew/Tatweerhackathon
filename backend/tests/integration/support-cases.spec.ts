import { randomUUID } from 'node:crypto';
import { TestClient } from '../support/client';
import { addMember, addRegionMember, createBranch, createUser } from '../support/factories/identity';
import { createOrder, createSaleWorld } from '../support/factories/orders-fixtures';
import { createTestApp, TestApp } from '../support/harness';

/** SupportCase (OpenAPI, additionalProperties: false). */
const CASE_FIELDS = ['id', 'businessId', 'orderId', 'kind', 'description', 'status', 'resolution'];

describe('BE-035 support cases (RQ-038)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  /** A verified merchant with a paid order of a customer and a SUPPORT operator in the merchant's region. */
  async function world() {
    const w = await createSaleWorld(t);
    const customer = await createUser(t.db, { displayName: 'Customer (synthetic)' });
    const order = await createOrder(t, w, { customerUserId: customer.id, publish: false });
    const support = await createUser(t.db, { displayName: 'Support (synthetic)' });
    await addRegionMember(t.db, { regionId: w.regionId, userId: support.id, role: 'SUPPORT' });
    return {
      ...w,
      order,
      customerId: customer.id,
      customer: await t.client().actAs(customer.id),
      ownerClient: await t.client().actAs(w.owner.id),
      supportId: support.id,
      support: await t.client().actAs(support.id),
    };
  }

  async function newClient(): Promise<{ id: string; c: TestClient }> {
    const u = await createUser(t.db);
    return { id: u.id, c: await t.client().actAs(u.id) };
  }

  async function regionStaff(regionId: string, role: 'COMMUNITY_ADMIN' | 'REVIEWER' | 'SUPPORT' | 'ANALYST') {
    const u = await newClient();
    await addRegionMember(t.db, { regionId, userId: u.id, role });
    return u;
  }

  const open = (c: TestClient, body: Record<string, unknown>, key: string | true = true) =>
    c.post('/v1/support-cases', body, { idempotencyKey: key });

  async function openOrderCase(w: Awaited<ReturnType<typeof world>>, description = 'My order is missing an item') {
    const res = await open(w.customer, { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  }

  const adminPath = (regionId: string, caseId?: string) => `/v1/admin/regions/${regionId}/support-cases${caseId ? `/${caseId}` : ''}`;
  const caseCount = async () => Number((await t.db.one(`SELECT count(*)::int AS n FROM support_cases`)).n);

  describe('openSupportCase', () => {
    it('opens an order case for the customer with the region derived from the order, idempotently', async () => {
      const w = await world();
      const key = `support-${randomUUID()}`;
      const body = { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'One box of dates was missing' };
      const res = await open(w.customer, body, key);
      expect(res.status).toBe(201);
      expect(res.headers.etag).toBe('"1"');
      expect(res.body.data).toEqual({
        id: expect.any(String),
        businessId: w.businessId,
        orderId: w.order.orderId,
        kind: 'ORDER_ISSUE',
        description: 'One box of dates was missing',
        status: 'OPEN',
      });
      const row = await t.db.one(`SELECT region_id, business_id, order_id, opened_by, assigned_to, status, version FROM support_cases WHERE id = $1`, [
        res.body.data.id,
      ]);
      expect(row).toEqual({
        region_id: w.regionId,
        business_id: w.businessId,
        order_id: w.order.orderId,
        opened_by: w.customerId,
        assigned_to: null,
        status: 'OPEN',
        version: 1,
      });

      // Same key + same body replays the same case; a different body under the same key conflicts.
      const replay = await open(w.customer, body, key);
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(res.body.data.id);
      const conflict = await open(w.customer, { ...body, description: 'A different complaint' }, key);
      expect(conflict.status).toBe(409);
      expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(Number((await t.db.one(`SELECT count(*)::int AS n FROM support_cases WHERE opened_by = $1`, [w.customerId])).n)).toBe(1);

      const audit = await t.db.query(`SELECT action, region_id, business_id, actor_user_id FROM audit_events WHERE resource_id = $1`, [res.body.data.id]);
      expect(audit).toEqual([{ action: 'support_case.opened', region_id: w.regionId, business_id: w.businessId, actor_user_id: w.customerId }]);
    });

    it('requires a session, CSRF and an Idempotency-Key', async () => {
      const w = await world();
      const body = { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'Missing item' };
      const guest = await t.client().asGuest();
      expect((await guest.post('/v1/support-cases', body, { idempotencyKey: true })).status).toBe(401);
      expect((await w.customer.post('/v1/support-cases', body)).status).toBe(400);
      const noCsrf = await w.customer.post('/v1/support-cases', body, { idempotencyKey: true, noCsrf: true });
      expect(noCsrf.status).toBe(403);
      expect(noCsrf.body.error.code).toBe('CSRF_INVALID');
    });

    it('lets related merchants open order and business cases', async () => {
      const w = await world();
      // Owner: order of their business, and a business-only case.
      const ownerOrder = await open(w.ownerClient, { orderId: w.order.orderId, kind: 'CUSTOMER_DISPUTE', description: 'Customer disputes the handover' });
      expect(ownerOrder.status).toBe(201);
      expect(ownerOrder.body.data).toMatchObject({ businessId: w.businessId, orderId: w.order.orderId });
      const biz = await open(w.ownerClient, { businessId: w.businessId, kind: 'PAYOUT_QUESTION', description: 'Payout schedule question' });
      expect(biz.status).toBe(201);
      expect(biz.body.data).toEqual({ id: expect.any(String), businessId: w.businessId, kind: 'PAYOUT_QUESTION', description: 'Payout schedule question', status: 'OPEN' });
      expect((await t.db.one(`SELECT region_id FROM support_cases WHERE id = $1`, [biz.body.data.id])).region_id).toBe(w.regionId);

      // Staff with orders.read covering the order's branch may reference the order.
      const cashier = await newClient();
      await addMember(t.db, { businessId: w.businessId, userId: cashier.id, role: 'STAFF', permissions: ['orders.read'], branchIds: [w.branchId] });
      expect((await open(cashier.c, { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'Wrong item handed over' })).status).toBe(201);
      // Any active member may open a business case.
      expect((await open(cashier.c, { businessId: w.businessId, kind: 'ACCOUNT', description: 'Cannot see shift report' })).status).toBe(201);
    });

    it('returns the same non-disclosing 404 for unrelated, forged or mismatched subjects', async () => {
      const w = await world();
      const other = await world();
      const stranger = await newClient();
      const before = await caseCount();
      const attempts: Array<[TestClient, Record<string, unknown>]> = [
        // Someone else's real order.
        [stranger.c, { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'Not my order' }],
        // A forged order id.
        [w.customer, { orderId: randomUUID(), kind: 'ORDER_ISSUE', description: 'Forged order' }],
        // Own order paired with another business.
        [w.customer, { orderId: w.order.orderId, businessId: other.businessId, kind: 'ORDER_ISSUE', description: 'Mismatched' }],
        // A business the user is not a member of (a customer of it is not a member either).
        [w.customer, { businessId: w.businessId, kind: 'ACCOUNT', description: 'Not my business' }],
        [stranger.c, { businessId: randomUUID(), kind: 'ACCOUNT', description: 'Forged business' }],
        // Another merchant's owner referencing this merchant's order.
        [other.ownerClient, { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'Competitor order' }],
      ];
      for (const [client, body] of attempts) {
        const res = await open(client, body);
        expect(res.status).toBe(404);
        expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Order or business not found' });
      }

      // Staff without orders.read, or whose branch scope does not cover the order, are not related to it.
      const noRead = await newClient();
      await addMember(t.db, { businessId: w.businessId, userId: noRead.id, role: 'STAFF', allBranches: true });
      expect((await open(noRead.c, { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'No orders.read' })).status).toBe(404);
      const otherBranch = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Pickup tent' });
      const scoped = await newClient();
      await addMember(t.db, { businessId: w.businessId, userId: scoped.id, role: 'STAFF', permissions: ['orders.read'], branchIds: [otherBranch.id] });
      expect((await open(scoped.c, { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'Other branch' })).status).toBe(404);
      // A revoked member is no longer related.
      const revoked = await newClient();
      await addMember(t.db, { businessId: w.businessId, userId: revoked.id, role: 'MANAGER' });
      await t.db.exec(`UPDATE business_memberships SET status = 'REVOKED', revoked_at = now() WHERE user_id = $1`, [revoked.id]);
      expect((await open(revoked.c, { businessId: w.businessId, kind: 'ACCOUNT', description: 'Revoked member' })).status).toBe(404);

      expect(await caseCount()).toBe(before);
    });

    it('validates the input strictly; the region can never be supplied by the client', async () => {
      const w = await world();
      const base = { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'Valid description' };
      const bad: Array<Record<string, unknown>> = [
        { ...base, regionId: randomUUID() },
        { ...base, status: 'RESOLVED' },
        { kind: 'ORDER_ISSUE', description: 'No subject at all' },
        { ...base, description: 'ab' },
        { ...base, description: '  \u0000\u0001 ' },
        { ...base, description: 'x'.repeat(4001) },
        { ...base, kind: 'k'.repeat(101) },
        { ...base, kind: '   ' },
        { ...base, orderId: 'not-a-uuid' },
      ];
      for (const body of bad) {
        const res = await open(w.customer, body);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      expect(Number((await t.db.one(`SELECT count(*)::int AS n FROM support_cases WHERE opened_by = $1`, [w.customerId])).n)).toBe(0);
    });

    it('stores plain text without control characters and never stores a card number', async () => {
      const w = await world();
      const description = '  Charged twice\r\non card 4111 1111 1111 1111\u0007 and 5500-0000-0000-0004. Ref 12345678901234 stays.<b>x</b>  ';
      const res = await open(w.customer, { orderId: w.order.orderId, kind: 'PAYMENT\u0000_DISPUTE', description });
      expect(res.status).toBe(201);
      const expected = 'Charged twice\non card [card number removed] and [card number removed]. Ref 12345678901234 stays.<b>x</b>';
      expect(res.body.data.description).toBe(expected);
      expect(res.body.data.kind).toBe('PAYMENT_DISPUTE');
      const row = await t.db.one(`SELECT description, kind FROM support_cases WHERE id = $1`, [res.body.data.id]);
      expect(row).toEqual({ description: expected, kind: 'PAYMENT_DISPUTE' });
      expect(row.description).not.toMatch(/4111|5500/);
    });

    it('rate-limits case creation per user', async () => {
      const w = await world();
      for (let i = 0; i < 10; i++) {
        expect((await open(w.ownerClient, { businessId: w.businessId, kind: 'ACCOUNT', description: `Question number ${i}` })).status).toBe(201);
      }
      const limited = await open(w.ownerClient, { businessId: w.businessId, kind: 'ACCOUNT', description: 'One too many' });
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // Other users are unaffected.
      expect((await open(w.customer, { orderId: w.order.orderId, kind: 'ORDER_ISSUE', description: 'Still allowed' })).status).toBe(201);
    });
  });

  describe('getSupportCase', () => {
    it('is visible to the opener and to support staff of that region only (audited), otherwise 404', async () => {
      const w = await world();
      const other = await world();
      const caseId = await openOrderCase(w);

      const own = await w.customer.get(`/v1/support-cases/${caseId}`);
      expect(own.status).toBe(200);
      expect(own.headers.etag).toBe('"1"');
      expect(own.headers['cache-control']).toContain('no-store');
      expect(own.body.data).toMatchObject({ id: caseId, status: 'OPEN', orderId: w.order.orderId });
      expect(Object.keys(own.body.data).every((k) => CASE_FIELDS.includes(k))).toBe(true);
      expect(await t.db.query(`SELECT 1 FROM audit_events WHERE resource_id = $1 AND action = 'support_case.accessed'`, [caseId])).toHaveLength(0);

      // Purpose-bound staff access is recorded.
      const staff = await w.support.get(`/v1/support-cases/${caseId}`);
      expect(staff.status).toBe(200);
      expect(staff.body.data.description).toBe('My order is missing an item');
      const communityAdmin = await regionStaff(w.regionId, 'COMMUNITY_ADMIN');
      expect((await communityAdmin.c.get(`/v1/support-cases/${caseId}`)).status).toBe(200);
      const accessed = await t.db.query(
        `SELECT actor_user_id, region_id FROM audit_events WHERE resource_id = $1 AND action = 'support_case.accessed' ORDER BY occurred_at`,
        [caseId],
      );
      expect(accessed).toEqual([
        { actor_user_id: w.supportId, region_id: w.regionId },
        { actor_user_id: communityAdmin.id, region_id: w.regionId },
      ]);

      // Everyone else: the same 404.
      const reviewer = await regionStaff(w.regionId, 'REVIEWER');
      const analyst = await regionStaff(w.regionId, 'ANALYST');
      const stranger = await newClient();
      for (const c of [other.support, reviewer.c, analyst.c, stranger.c, w.ownerClient]) {
        const res = await c.get(`/v1/support-cases/${caseId}`);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
      expect((await w.customer.get(`/v1/support-cases/${randomUUID()}`)).status).toBe(404);
      expect((await w.customer.get(`/v1/support-cases/not-a-uuid`)).status).toBe(400);
      expect((await t.client().get(`/v1/support-cases/${caseId}`)).status).toBe(401);
    });
  });

  describe('listRegionalSupportCases', () => {
    it('lists only the region\'s active cases, oldest first, with cursor pagination', async () => {
      const w = await world();
      const other = await world();
      const a = await openOrderCase(w, 'First case');
      const b = (await open(w.ownerClient, { businessId: w.businessId, kind: 'ACCOUNT', description: 'Second case' })).body.data.id;
      const c = await openOrderCase(w, 'Third case');
      const closed = await openOrderCase(w, 'Spam case');
      await openOrderCase(other, 'Other region case');
      const close = await w.support.patch(adminPath(w.regionId, closed), { status: 'CLOSED', resolution: 'Duplicate of an earlier case' });
      expect(close.status).toBe(200);

      const first = await w.support.get(`${adminPath(w.regionId)}?limit=2`);
      expect(first.status).toBe(200);
      expect(first.body.data.map((x: { id: string }) => x.id)).toEqual([a, b]);
      expect(first.body.page.nextCursor).toEqual(expect.any(String));
      const second = await w.support.get(`${adminPath(w.regionId)}?limit=2&cursor=${encodeURIComponent(first.body.page.nextCursor)}`);
      expect(second.status).toBe(200);
      expect(second.body.data.map((x: { id: string }) => x.id)).toEqual([c]);
      expect(second.body.page).toEqual({ nextCursor: null });
      for (const item of [...first.body.data, ...second.body.data]) {
        expect(Object.keys(item).every((k) => CASE_FIELDS.includes(k))).toBe(true);
      }
      expect((await w.support.get(`${adminPath(w.regionId)}?cursor=garbage`)).status).toBe(400);
      expect((await w.support.get(`${adminPath(w.regionId)}?limit=101`)).status).toBe(400);
    });

    it('requires region.support.read in that region: other region 404, missing permission 403', async () => {
      const w = await world();
      const other = await world();
      await openOrderCase(w);
      expect((await other.support.get(adminPath(w.regionId))).status).toBe(404);
      expect((await w.customer.get(adminPath(w.regionId))).status).toBe(404);
      expect((await w.ownerClient.get(adminPath(w.regionId))).status).toBe(404);
      const reviewer = await regionStaff(w.regionId, 'REVIEWER');
      const denied = await reviewer.c.get(adminPath(w.regionId));
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('PERMISSION_DENIED');
      const communityAdmin = await regionStaff(w.regionId, 'COMMUNITY_ADMIN');
      expect((await communityAdmin.c.get(adminPath(w.regionId))).status).toBe(200);
      expect((await t.client().get(adminPath(w.regionId))).status).toBe(401);
    });

    it('minimizes triage data: contact details masked and long text clipped', async () => {
      const w = await world();
      const description = `Call me on +971 50 123 4567 or mail buyer.synthetic@example.com about order. ${'detail '.repeat(150)}`;
      const caseId = await openOrderCase(w, description);
      const queue = await w.support.get(adminPath(w.regionId));
      const item = queue.body.data.find((x: { id: string }) => x.id === caseId);
      expect(item.description).toContain('Call me on [number] or mail [email] about order.');
      expect(item.description).not.toMatch(/example\.com|123 4567/);
      expect(item.description.length).toBeLessThanOrEqual(500);
      // The full text is available through the audited single-case read.
      const full = await w.support.get(`/v1/support-cases/${caseId}`);
      expect(full.body.data.description).toBe(description.trim());
    });
  });

  describe('updateSupportCase', () => {
    it('assigns, works, resolves, reopens and closes with versions, reasons and audit', async () => {
      const w = await world();
      const caseId = await openOrderCase(w);
      const second = await regionStaff(w.regionId, 'SUPPORT');
      const path = adminPath(w.regionId, caseId);

      const assigned = await w.support.patch(path, { status: 'IN_PROGRESS', assignedTo: second.id }, { ifMatch: 1 });
      expect(assigned.status).toBe(200);
      expect(assigned.headers.etag).toBe('"2"');
      expect(assigned.body.data).toMatchObject({ id: caseId, status: 'IN_PROGRESS' });
      expect(Object.keys(assigned.body.data).every((k) => CASE_FIELDS.includes(k))).toBe(true);
      expect((await t.db.one(`SELECT assigned_to FROM support_cases WHERE id = $1`, [caseId])).assigned_to).toBe(second.id);

      // Stale If-Match → 412 with the current version.
      const stale = await second.c.patch(path, { status: 'WAITING' }, { ifMatch: 1 });
      expect(stale.status).toBe(412);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
      expect((await second.c.patch(path, { status: 'WAITING' }, { ifMatch: 'garbage' })).status).toBe(400);

      // Resolving needs a reason; a resolution is not accepted for a non-terminal status.
      const noReason = await second.c.patch(path, { status: 'RESOLVED' }, { ifMatch: 2 });
      expect(noReason.status).toBe(400);
      expect(noReason.body.error.details[0].field).toBe('resolution');
      expect((await second.c.patch(path, { status: 'RESOLVED', resolution: '  ' }, { ifMatch: 2 })).status).toBe(400);
      expect((await second.c.patch(path, { status: 'WAITING', resolution: 'Not yet' }, { ifMatch: 2 })).status).toBe(400);
      expect((await t.db.one(`SELECT version FROM support_cases WHERE id = $1`, [caseId])).version).toBe(2);

      const resolved = await second.c.patch(path, { status: 'RESOLVED', resolution: 'Merchant re-delivered the missing box' }, { ifMatch: 2 });
      expect(resolved.status).toBe(200);
      expect(resolved.body.data).toMatchObject({ status: 'RESOLVED', resolution: 'Merchant re-delivered the missing box' });
      // The opener sees the outcome.
      expect((await w.customer.get(`/v1/support-cases/${caseId}`)).body.data).toMatchObject({ status: 'RESOLVED', resolution: 'Merchant re-delivered the missing box' });

      // Reopen clears the resolution (kept in audit); RESOLVED → RESOLVED is not a transition.
      expect((await second.c.patch(path, { status: 'RESOLVED', resolution: 'Again' }, { ifMatch: 3 })).status).toBe(409);
      const reopened = await second.c.patch(path, { status: 'IN_PROGRESS' }, { ifMatch: 3 });
      expect(reopened.status).toBe(200);
      expect(reopened.body.data.resolution).toBeUndefined();
      const closed = await second.c.patch(path, { status: 'CLOSED', resolution: 'Customer confirmed receipt' });
      expect(closed.status).toBe(200);
      expect(closed.headers.etag).toBe('"5"');

      // CLOSED is terminal.
      const after = await second.c.patch(path, { status: 'IN_PROGRESS' });
      expect(after.status).toBe(409);
      expect(after.body.error.code).toBe('INVALID_STATE_TRANSITION');

      const audit = await t.db.query(
        `SELECT action, actor_user_id, region_id, business_id, reason, detail->>'fromStatus' AS from_status, detail->>'toStatus' AS to_status
           FROM audit_events WHERE resource_id = $1 AND action <> 'support_case.opened' AND action <> 'support_case.accessed' ORDER BY occurred_at, id`,
        [caseId],
      );
      expect(audit).toEqual([
        { action: 'support_case.updated', actor_user_id: w.supportId, region_id: w.regionId, business_id: w.businessId, reason: null, from_status: 'OPEN', to_status: 'IN_PROGRESS' },
        { action: 'support_case.resolved', actor_user_id: second.id, region_id: w.regionId, business_id: w.businessId, reason: 'Merchant re-delivered the missing box', from_status: 'IN_PROGRESS', to_status: 'RESOLVED' },
        { action: 'support_case.reopened', actor_user_id: second.id, region_id: w.regionId, business_id: w.businessId, reason: null, from_status: 'RESOLVED', to_status: 'IN_PROGRESS' },
        { action: 'support_case.closed', actor_user_id: second.id, region_id: w.regionId, business_id: w.businessId, reason: 'Customer confirmed receipt', from_status: 'IN_PROGRESS', to_status: 'CLOSED' },
      ]);
    });

    it('closing a resolved case keeps its resolution', async () => {
      const w = await world();
      const caseId = await openOrderCase(w);
      const path = adminPath(w.regionId, caseId);
      expect((await w.support.patch(path, { status: 'RESOLVED', resolution: 'Refund handled by the merchant' })).status).toBe(200);
      const closed = await w.support.patch(path, { status: 'CLOSED' });
      expect(closed.status).toBe(200);
      expect(closed.body.data).toMatchObject({ status: 'CLOSED', resolution: 'Refund handled by the merchant' });
    });

    it('enforces region.support.manage and region scope', async () => {
      const w = await world();
      const other = await world();
      const caseId = await openOrderCase(w);
      const otherCase = await openOrderCase(other);
      const body = { status: 'IN_PROGRESS' };
      // Other region's operator, either via its own region path or by editing the URL.
      expect((await other.support.patch(adminPath(w.regionId, caseId), body)).status).toBe(404);
      expect((await other.support.patch(adminPath(other.regionId, caseId), body)).status).toBe(404);
      // A case of region B addressed through region A's path is not found.
      expect((await w.support.patch(adminPath(w.regionId, otherCase), body)).status).toBe(404);
      // Region members without the manage permission (a community admin only reads support).
      for (const role of ['COMMUNITY_ADMIN', 'REVIEWER', 'ANALYST'] as const) {
        const staff = await regionStaff(w.regionId, role);
        const res = await staff.c.patch(adminPath(w.regionId, caseId), body);
        expect(res.status).toBe(403);
      }
      // Customers and merchants are not support.
      expect((await w.customer.patch(adminPath(w.regionId, caseId), body)).status).toBe(404);
      expect((await w.ownerClient.patch(adminPath(w.regionId, caseId), body)).status).toBe(404);
      expect((await w.support.patch(adminPath(w.regionId, randomUUID()), body)).status).toBe(404);
      expect((await w.support.patch(adminPath(w.regionId, caseId), body, { noCsrf: true })).status).toBe(403);
      expect((await t.db.one(`SELECT status, version FROM support_cases WHERE id = $1`, [caseId]))).toEqual({ status: 'OPEN', version: 1 });
    });

    it('validates assignees: support operators of the region who are not parties', async () => {
      const w = await world();
      const caseId = await openOrderCase(w);
      const path = adminPath(w.regionId, caseId);
      const stranger = await newClient();
      const reviewer = await regionStaff(w.regionId, 'REVIEWER');
      const other = await world();
      for (const assignee of [stranger.id, reviewer.id, other.supportId, randomUUID()]) {
        const res = await w.support.patch(path, { status: 'IN_PROGRESS', assignedTo: assignee });
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe('INVALID_ASSIGNEE');
      }
      // A support operator who also works for the merchant cannot be assigned its case.
      const conflicted = await regionStaff(w.regionId, 'SUPPORT');
      await addMember(t.db, { businessId: w.businessId, userId: conflicted.id, role: 'STAFF', allBranches: true });
      const res = await w.support.patch(path, { status: 'IN_PROGRESS', assignedTo: conflicted.id });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('ASSIGNEE_CONFLICT_OF_INTEREST');
      expect((await t.db.one(`SELECT assigned_to, version FROM support_cases WHERE id = $1`, [caseId]))).toEqual({ assigned_to: null, version: 1 });
    });

    it('rejects unknown fields: support cannot edit amounts or order/payment records', async () => {
      const w = await world();
      const caseId = await openOrderCase(w);
      const path = adminPath(w.regionId, caseId);
      for (const extra of [{ amountMinor: 100 }, { refundMinor: 4500 }, { orderStatus: 'CANCELLED' }, { regionId: randomUUID() }, { description: 'rewritten' }]) {
        const res = await w.support.patch(path, { status: 'IN_PROGRESS', ...extra });
        expect(res.status).toBe(400);
      }
      expect((await w.support.patch(path, { resolution: 'No status given' })).status).toBe(400);
      expect((await w.support.patch(path, { status: 'ESCALATED' })).status).toBe(400);
    });

    it('records a resolution without touching the order, checkout, payment or refunds', async () => {
      const w = await world();
      const caseId = await openOrderCase(w, 'I was charged but want a refund of AED 90');
      const snapshot = async () => ({
        order: await t.db.one(`SELECT * FROM orders WHERE id = $1`, [w.order.orderId]),
        checkout: await t.db.one(`SELECT * FROM checkouts WHERE id = $1`, [w.order.checkoutId]),
        payment: await t.db.one(`SELECT * FROM payment_attempts WHERE id = $1`, [w.order.paymentAttemptId]),
        allocations: await t.db.query(`SELECT * FROM order_payment_allocations WHERE order_id = $1`, [w.order.orderId]),
        refunds: await t.db.query(`SELECT * FROM refunds WHERE order_id = $1`, [w.order.orderId]),
        outbox: Number((await t.db.one(`SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id = $1`, [w.order.orderId])).n),
      });
      const before = await snapshot();
      const res = await w.support.patch(adminPath(w.regionId, caseId), { status: 'RESOLVED', resolution: 'Refund to be issued by the merchant through the refund flow' });
      expect(res.status).toBe(200);
      expect(await snapshot()).toEqual(before);
      expect(before.order.total_minor).toBe(w.order.totalMinor);
    });

    it('a party to the case cannot resolve it; it can only hand it to an independent operator', async () => {
      const w = await world();
      const caseId = await openOrderCase(w);
      const path = adminPath(w.regionId, caseId);
      // The support operator also works for the merchant in the case.
      await addMember(t.db, { businessId: w.businessId, userId: w.supportId, role: 'STAFF', allBranches: true });
      for (const body of [
        { status: 'RESOLVED', resolution: 'Nothing wrong with our order' },
        { status: 'CLOSED', resolution: 'Closing my own dispute' },
        { status: 'WAITING' },
        { status: 'OPEN', assignedTo: w.supportId },
      ]) {
        const res = await w.support.patch(path, body);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('CONFLICT_OF_INTEREST');
      }
      expect((await t.db.one(`SELECT status, version FROM support_cases WHERE id = $1`, [caseId]))).toEqual({ status: 'OPEN', version: 1 });

      const independent = await regionStaff(w.regionId, 'SUPPORT');
      const handed = await w.support.patch(path, { status: 'OPEN', assignedTo: independent.id }, { ifMatch: 1 });
      expect(handed.status).toBe(200);
      expect((await independent.c.patch(path, { status: 'RESOLVED', resolution: 'Independent review: replacement shipped' }, { ifMatch: 2 })).status).toBe(200);

      // The business owner who is also a regional support operator cannot resolve a case about the business.
      const ownerCase = await openOrderCase(w, 'Another issue');
      await addRegionMember(t.db, { regionId: w.regionId, userId: w.owner.id, role: 'SUPPORT' });
      const self = await w.ownerClient.patch(adminPath(w.regionId, ownerCase), { status: 'RESOLVED', resolution: 'My own shop is fine' });
      expect(self.status).toBe(403);
      expect(self.body.error.code).toBe('CONFLICT_OF_INTEREST');

      // An operator who opened a case as a customer cannot resolve their own case.
      const staffCustomer = await regionStaff(w.regionId, 'SUPPORT');
      const own = await createOrder(t, w, { customerUserId: staffCustomer.id, publish: false });
      const opened = await open(staffCustomer.c, { orderId: own.orderId, kind: 'ORDER_ISSUE', description: 'My own purchase' });
      expect(opened.status).toBe(201);
      const resolveOwn = await staffCustomer.c.patch(adminPath(w.regionId, opened.body.data.id), { status: 'RESOLVED', resolution: 'Resolved in my favour' });
      expect(resolveOwn.status).toBe(403);
    });

    it('concurrent updates with the same If-Match apply exactly once', async () => {
      const w = await world();
      const caseId = await openOrderCase(w);
      const second = await regionStaff(w.regionId, 'SUPPORT');
      const path = adminPath(w.regionId, caseId);
      const [a, b] = await Promise.all([
        w.support.patch(path, { status: 'RESOLVED', resolution: 'Resolved by operator A' }, { ifMatch: 1 }),
        second.c.patch(path, { status: 'CLOSED', resolution: 'Closed by operator B' }, { ifMatch: 1 }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 412]);
      const row = await t.db.one(`SELECT status, version FROM support_cases WHERE id = $1`, [caseId]);
      expect(row.version).toBe(2);
      expect(['RESOLVED', 'CLOSED']).toContain(row.status);
      expect(await t.db.query(`SELECT 1 FROM audit_events WHERE resource_id = $1 AND action IN ('support_case.resolved','support_case.closed')`, [caseId])).toHaveLength(1);
    });
  });
});
