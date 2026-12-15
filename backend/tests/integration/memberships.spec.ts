import { TestClient } from '../support/client';
import { createTestApp, TestApp } from '../support/harness';
import { addMember, createBranch, createMerchantWorld, createUser } from '../support/factories/identity';
import { branchInput } from '../support/factories/merchant';
import { DevInboxInvitationDelivery, InvitationDelivery } from '../../src/features/memberships/invitation-delivery';

describe('BE-004 memberships and employee invitations', () => {
  let t: TestApp;
  let inbox: DevInboxInvitationDelivery;
  beforeAll(async () => {
    t = await createTestApp();
    inbox = t.app.get(InvitationDelivery) as DevInboxInvitationDelivery;
  });
  afterAll(() => t.close());

  const staffInvite = (identifier: string, overrides: Record<string, unknown> = {}) => ({
    identifier,
    role: 'STAFF',
    permissions: [],
    branchIds: [],
    allBranches: true,
    ...overrides,
  });

  async function invite(c: TestClient, businessId: string, body: Record<string, unknown>) {
    return c.post(`/v1/businesses/${businessId}/invitations`, body, { idempotencyKey: true });
  }

  describe('inviteEmployee / acceptInvitation', () => {
    it('delivers a one-time token, stores only hashes/ciphertext and binds acceptance to the invited identity', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const invitee = await createUser(t.db);
      const key = 'invite-key-000001';
      const res = await owner.post(
        `/v1/businesses/${w.businessId}/invitations`,
        staffInvite(invitee.phone, { permissions: ['orders.read'], branchIds: [w.branchId], allBranches: false }),
        { idempotencyKey: key },
      );
      expect(res.status).toBe(201);
      expect(Object.keys(res.body.data).sort()).toEqual([
        'allBranches', 'branchIds', 'createdAt', 'deliveryStatus', 'destinationHint', 'expiresAt', 'id', 'permissions', 'role', 'status',
      ]);
      expect(res.body.data).toMatchObject({ status: 'PENDING', deliveryStatus: 'SIMULATED', role: 'STAFF', allBranches: false, branchIds: [w.branchId] });
      // G3: the invited contact is only ever shown masked.
      expect(res.body.data.destinationHint).toBe(`${invitee.phone.slice(0, 6)}•••${invitee.phone.slice(-4)}`);
      expect(JSON.stringify(res.body)).not.toContain(invitee.phone);
      const ttl = new Date(res.body.data.expiresAt).getTime() - Date.now();
      expect(ttl).toBeGreaterThan(6.9 * 86_400_000);
      expect(ttl).toBeLessThanOrEqual(7 * 86_400_000);

      const message = inbox.latest(invitee.phone)!;
      expect(message.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(JSON.stringify(res.body)).not.toContain(message.token);
      const row = await t.db.one(`SELECT * FROM membership_invitations WHERE id = $1`, [res.body.data.id]);
      expect(row.token_hash).not.toContain(message.token);
      expect(row.destination_hash).not.toContain(invitee.phone);
      expect(Buffer.from(row.destination_encrypted).toString('utf8')).not.toContain(invitee.phone);

      // Replay returns the same invitation and does not create a second one or re-deliver.
      const replay = await owner.post(
        `/v1/businesses/${w.businessId}/invitations`,
        staffInvite(invitee.phone, { permissions: ['orders.read'], branchIds: [w.branchId], allBranches: false }),
        { idempotencyKey: key },
      );
      expect(replay.body.data.id).toBe(res.body.data.id);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM membership_invitations WHERE business_id = $1`, [w.businessId])).n).toBe(1);

      // Someone else holding the link cannot use it.
      const stranger = await t.client().actAs((await createUser(t.db)).id);
      const mismatch = await stranger.post(`/v1/invitations/${message.token}/accept`, undefined, { idempotencyKey: true });
      expect(mismatch.status).toBe(403);
      expect(mismatch.body.error.code).toBe('INVITATION_IDENTITY_MISMATCH');
      expect((await t.client().post(`/v1/invitations/${message.token}/accept`, undefined, { idempotencyKey: true })).status).toBe(401);

      const ic = await t.client().actAs(invitee.id);
      const accepted = await ic.post(`/v1/invitations/${message.token}/accept`, undefined, { idempotencyKey: true });
      expect(accepted.status).toBe(201);
      expect(accepted.body.data).toMatchObject({
        businessId: w.businessId,
        userId: invitee.id,
        role: 'STAFF',
        branchIds: [w.branchId],
        allBranches: false,
        status: 'ACTIVE',
      });
      expect(accepted.body.data.permissions).toEqual(expect.arrayContaining(['orders.read', 'checkout.create']));
      expect(accepted.body.data.permissions).not.toContain('payments.confirm_manual');

      const again = await ic.post(`/v1/invitations/${message.token}/accept`, undefined, { idempotencyKey: true });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');
      const audit = await t.db.query(`SELECT action FROM audit_events WHERE business_id = $1 AND action LIKE 'membership.%' ORDER BY occurred_at`, [w.businessId]);
      expect(audit.map((a) => a.action)).toEqual(['membership.invitation.created', 'membership.invitation.accepted']);
    });

    it('accepts concurrently at most once', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const invitee = await createUser(t.db);
      await invite(owner, w.businessId, staffInvite(invitee.phone));
      const token = inbox.latest(invitee.phone)!.token;
      const ic = await t.client().actAs(invitee.id);
      const results = await Promise.all([1, 2, 3].map(() => ic.post(`/v1/invitations/${token}/accept`, undefined, { idempotencyKey: true })));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM business_memberships WHERE business_id = $1 AND user_id = $2`, [w.businessId, invitee.id])).n).toBe(1);
    });

    it('rejects expired, revoked, superseded, malformed and unknown tokens', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const invitee = await createUser(t.db);
      const ic = await t.client().actAs(invitee.id);

      const first = await invite(owner, w.businessId, staffInvite(invitee.phone));
      const firstToken = inbox.latest(invitee.phone)!.token;
      await t.db.exec(`UPDATE membership_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [first.body.data.id]);
      const expired = await ic.post(`/v1/invitations/${firstToken}/accept`, undefined, { idempotencyKey: true });
      expect(expired.status).toBe(410);
      expect(expired.body.error.code).toBe('INVITATION_EXPIRED');

      const second = await invite(owner, w.businessId, staffInvite(invitee.phone));
      const secondToken = inbox.latest(invitee.phone)!.token;
      await invite(owner, w.businessId, staffInvite(invitee.phone, { permissions: ['orders.read'] }));
      const thirdToken = inbox.latest(invitee.phone)!.token;
      const superseded = await ic.post(`/v1/invitations/${secondToken}/accept`, undefined, { idempotencyKey: true });
      expect(superseded.status).toBe(410);
      expect(superseded.body.error.code).toBe('INVITATION_REVOKED');
      expect(second.body.data.id).not.toBe(first.body.data.id);

      const pending = await owner.get(`/v1/businesses/${w.businessId}/invitations`);
      expect(pending.status).toBe(200);
      // Each newer invitation to the same person supersedes (revokes) every older pending one.
      expect(pending.body.data).toHaveLength(1);
      const newest = pending.body.data[0];
      expect(newest.status).toBe('PENDING');
      const states = await t.db.query(
        `SELECT revoked_at IS NOT NULL AS revoked FROM membership_invitations WHERE business_id = $1 ORDER BY created_at`,
        [w.businessId],
      );
      expect(states.map((s) => s.revoked)).toEqual([true, true, false]);
      const revoke = await owner.delete(`/v1/businesses/${w.businessId}/invitations/${newest.id}`);
      expect(revoke.status).toBe(200);
      expect(revoke.body.data).toEqual({ accepted: true, reference: newest.id });
      expect((await owner.delete(`/v1/businesses/${w.businessId}/invitations/${newest.id}`)).status).toBe(200);
      const revoked = await ic.post(`/v1/invitations/${thirdToken}/accept`, undefined, { idempotencyKey: true });
      expect(revoked.status).toBe(410);

      expect((await ic.post(`/v1/invitations/${'x'.repeat(5)}/accept`, undefined, { idempotencyKey: true })).body.error.code).toBe('INVALID_TOKEN_FORMAT');
      expect((await ic.post(`/v1/invitations/${'A'.repeat(43)}/accept`, undefined, { idempotencyKey: true })).status).toBe(404);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM business_memberships WHERE user_id = $1`, [invitee.id])).n).toBe(0);
    });

    it('a stale invitation cannot restore revoked access, but a fresh one can', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const person = await createUser(t.db);
      await invite(owner, w.businessId, staffInvite(person.phone));
      const staleToken = inbox.latest(person.phone)!.token;
      // The person joined through another path before using this invitation, then was removed.
      const m = await addMember(t.db, { businessId: w.businessId, userId: person.id, role: 'STAFF', allBranches: true });
      await new Promise((r) => setTimeout(r, 5));
      const revoke = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${m.id}`, { status: 'REVOKED' });
      expect(revoke.status).toBe(200);
      expect(revoke.body.data.status).toBe('REVOKED');
      const pc = await t.client().actAs(person.id);
      const stale = await pc.post(`/v1/invitations/${staleToken}/accept`, undefined, { idempotencyKey: true });
      expect(stale.status).toBe(410);
      expect(stale.body.error.code).toBe('INVITATION_STALE');
      expect((await pc.get(`/v1/businesses/${w.businessId}/management`)).status).toBe(404);

      await invite(owner, w.businessId, staffInvite(person.phone));
      const fresh = await pc.post(`/v1/invitations/${inbox.latest(person.phone)!.token}/accept`, undefined, { idempotencyKey: true });
      expect(fresh.status).toBe(201);
      expect(fresh.body.data).toMatchObject({ id: m.id, status: 'ACTIVE' });
      expect((await pc.get(`/v1/businesses/${w.businessId}/management`)).status).toBe(200);
    });

    it('re-checks the inviter at acceptance: reduced or revoked inviters cannot grant access later', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const mgr = await createUser(t.db);
      const mgrMembership = await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', allBranches: true, permissions: ['memberships.invite'] });
      const mc = await t.client().actAs(mgr.id);
      const a = await createUser(t.db);
      const b = await createUser(t.db);
      expect((await invite(mc, w.businessId, staffInvite(a.phone))).status).toBe(201);
      const tokenA = inbox.latest(a.phone)!.token;
      expect((await invite(mc, w.businessId, staffInvite(b.phone))).status).toBe(201);
      const tokenB = inbox.latest(b.phone)!.token;

      // Owner removes the manager's invite permission: pending invitations can no longer be accepted.
      expect((await owner.patch(`/v1/businesses/${w.businessId}/memberships/${mgrMembership.id}`, { permissions: [] })).status).toBe(200);
      const ac = await t.client().actAs(a.id);
      const staleA = await ac.post(`/v1/invitations/${tokenA}/accept`, undefined, { idempotencyKey: true });
      expect(staleA.status).toBe(410);
      expect(staleA.body.error.code).toBe('INVITATION_STALE');

      // Owner revokes the manager: their remaining invitations are revoked.
      expect((await owner.patch(`/v1/businesses/${w.businessId}/memberships/${mgrMembership.id}`, { status: 'REVOKED' })).status).toBe(200);
      const bc = await t.client().actAs(b.id);
      expect((await bc.post(`/v1/invitations/${tokenB}/accept`, undefined, { idempotencyKey: true })).status).toBe(410);
    });

    it('enforces delegation: no self-escalation, financial grants owner-only, grantable sets, branch scope', async () => {
      const w = await createMerchantWorld(t.db);
      const other = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Other stall' });
      const foreign = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const mgr = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', permissions: ['memberships.invite', 'products.write'], branchIds: [w.branchId] });
      const mc = await t.client().actAs(mgr.id);
      const target = (await createUser(t.db)).phone;
      const scoped = { allBranches: false, branchIds: [w.branchId] };

      // Financial permissions (explicit, or via the MANAGER role defaults) are owner-only.
      expect((await invite(mc, w.businessId, staffInvite(target, { ...scoped, permissions: ['payments.confirm_manual'] }))).status).toBe(403);
      expect((await invite(mc, w.businessId, staffInvite(target, { ...scoped, role: 'MANAGER' }))).status).toBe(403);
      // Cannot grant what the inviter lacks; cannot broaden branch scope.
      expect((await invite(mc, w.businessId, staffInvite(target, { ...scoped, role: 'STAFF', permissions: ['inventory.adjust'] }))).status).toBe(403);
      expect((await invite(mc, w.businessId, staffInvite(target))).status).toBe(403); // allBranches
      expect((await invite(mc, w.businessId, staffInvite(target, { allBranches: false, branchIds: [other.id] }))).status).toBe(403);
      // Allowed: staff with non-financial grants the manager holds, within its branch.
      expect((await invite(mc, w.businessId, staffInvite(target, { ...scoped, permissions: ['orders.read'] }))).status).toBe(201);

      // Role grantable sets and catalog apply to everyone, including the owner.
      const notGrantable = await invite(owner, w.businessId, staffInvite(target, { permissions: ['products.write'] }));
      expect(notGrantable.status).toBe(422);
      expect(notGrantable.body.error.code).toBe('PERMISSION_NOT_GRANTABLE');
      expect((await invite(owner, w.businessId, staffInvite(target, { permissions: ['memberships.manage'], role: 'MANAGER' }))).status).toBe(422);
      expect((await invite(owner, w.businessId, staffInvite(target, { permissions: ['god.mode'] }))).status).toBe(400);
      const foreignBranch = await invite(owner, w.businessId, staffInvite(target, { allBranches: false, branchIds: [foreign.branchId] }));
      expect(foreignBranch.status).toBe(422);
      expect(foreignBranch.body.error.code).toBe('BRANCH_NOT_IN_BUSINESS');
      expect((await invite(owner, w.businessId, staffInvite(target, { role: 'OWNER' }))).status).toBe(400);
      // Owner may grant financial permissions.
      expect((await invite(owner, w.businessId, staffInvite(target, { role: 'MANAGER', permissions: ['finance.read', 'refunds.request'] }))).status).toBe(201);

      // Staff without memberships.invite: 403; outsiders: 404; existing members: 409.
      const staff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', allBranches: true });
      const sc = await t.client().actAs(staff.id);
      expect((await invite(sc, w.businessId, staffInvite(target))).status).toBe(403);
      const outsider = await t.client().actAs(foreign.owner.id);
      expect((await invite(outsider, w.businessId, staffInvite(target))).status).toBe(404);
      const dup = await invite(owner, w.businessId, staffInvite(staff.phone));
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('ALREADY_MEMBER');
      expect((await invite(owner, w.businessId, staffInvite('not a phone'))).status).toBe(400);
    });

    it('invitation reads and revocation are business-scoped', async () => {
      const a = await createMerchantWorld(t.db);
      const b = await createMerchantWorld(t.db);
      const ownerA = await t.client().actAs(a.owner.id);
      const ownerB = await t.client().actAs(b.owner.id);
      const person = await createUser(t.db);
      const inv = await invite(ownerA, a.businessId, staffInvite(person.phone));
      expect((await ownerB.get(`/v1/businesses/${a.businessId}/invitations`)).status).toBe(404);
      expect((await ownerB.delete(`/v1/businesses/${b.businessId}/invitations/${inv.body.data.id}`)).status).toBe(404);
      expect((await ownerB.delete(`/v1/businesses/${a.businessId}/invitations/${inv.body.data.id}`)).status).toBe(404);
      const pc = await t.client().actAs(person.id);
      await pc.post(`/v1/invitations/${inbox.latest(person.phone)!.token}/accept`, undefined, { idempotencyKey: true });
      const afterAccept = await ownerA.delete(`/v1/businesses/${a.businessId}/invitations/${inv.body.data.id}`);
      expect(afterAccept.status).toBe(409);
      expect((await ownerA.get(`/v1/businesses/${a.businessId}/invitations`)).body.data).toHaveLength(0);
    });
  });

  describe('listBusinessMemberships / updateMembership', () => {
    it('lists employees for members with memberships.read only', async () => {
      const w = await createMerchantWorld(t.db);
      const mgr = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', allBranches: true });
      const staff = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', branchIds: [w.branchId] });
      const owner = await t.client().actAs(w.owner.id);
      const res = await owner.get(`/v1/businesses/${w.businessId}/memberships`);
      expect(res.status).toBe(200);
      expect(res.body.data.map((m: { role: string }) => m.role)).toEqual(['OWNER', 'MANAGER', 'STAFF']);
      expect(res.body.data[2]).toMatchObject({ userId: staff.id, branchIds: [w.branchId], allBranches: false, status: 'ACTIVE' });
      expect((await (await t.client().actAs(mgr.id)).get(`/v1/businesses/${w.businessId}/memberships?limit=1`)).body.page.nextCursor).toEqual(expect.any(String));
      expect((await (await t.client().actAs(staff.id)).get(`/v1/businesses/${w.businessId}/memberships`)).status).toBe(403);
      const other = await createMerchantWorld(t.db);
      expect((await (await t.client().actAs(other.owner.id)).get(`/v1/businesses/${w.businessId}/memberships`)).status).toBe(404);
    });

    it('owner changes grants with audit; members cannot self-escalate or use memberships.manage', async () => {
      const w = await createMerchantWorld(t.db);
      const second = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Second' });
      const staff = await createUser(t.db);
      const sm = await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', branchIds: [w.branchId] });
      const mgr = await createUser(t.db);
      // memberships.manage is not grantable to managers: a stored grant has no effect.
      const mm = await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', allBranches: true, permissions: ['memberships.manage', 'memberships.invite'] });
      const owner = await t.client().actAs(w.owner.id);
      const sc = await t.client().actAs(staff.id);
      const mc = await t.client().actAs(mgr.id);

      expect((await sc.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, { permissions: ['payments.confirm_manual'] })).status).toBe(403);
      expect((await mc.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, { permissions: ['orders.read'] })).status).toBe(403);
      expect((await mc.patch(`/v1/businesses/${w.businessId}/memberships/${mm.id}`, { role: 'MANAGER' })).status).toBe(403);

      const ownerMembership = await t.db.one(`SELECT id FROM business_memberships WHERE business_id = $1 AND role = 'OWNER'`, [w.businessId]);
      const self = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${ownerMembership.id}`, { role: 'STAFF' });
      expect(self.status).toBe(403);

      const upd = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, {
        permissions: ['payments.confirm_manual', 'orders.read'],
        branchIds: [w.branchId, second.id],
      });
      expect(upd.status).toBe(200);
      expect(upd.body.data.permissions).toEqual(expect.arrayContaining(['payments.confirm_manual', 'orders.read']));
      expect(upd.body.data.branchIds.sort()).toEqual([w.branchId, second.id].sort());
      const promote = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, { role: 'MANAGER', permissions: ['products.write'] });
      expect(promote.status).toBe(200);
      expect(promote.body.data.role).toBe('MANAGER');
      expect(promote.body.data.permissions).toContain('products.write');
      const demote = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, { role: 'STAFF' });
      expect(demote.body.data.permissions).not.toContain('products.write');

      const foreign = await createMerchantWorld(t.db);
      const foreignBranch = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, { branchIds: [foreign.branchId] });
      expect(foreignBranch.status).toBe(422);
      expect((await owner.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, { role: 'OWNER' })).status).toBe(400);
      expect((await owner.patch(`/v1/businesses/${w.businessId}/memberships/${sm.id}`, { userId: w.owner.id })).status).toBe(400);
      // A membership of another business is invisible.
      const fm = await t.db.one(`SELECT id FROM business_memberships WHERE business_id = $1`, [foreign.businessId]);
      expect((await owner.patch(`/v1/businesses/${w.businessId}/memberships/${fm.id}`, { status: 'REVOKED' })).status).toBe(404);

      const audit = await t.db.query(`SELECT action, detail FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at`, [sm.id]);
      expect(audit.map((a) => a.action)).toEqual(['membership.updated', 'membership.updated', 'membership.updated']);
      expect(audit[0].detail.before.permissions).not.toContain('payments.confirm_manual');
      expect(audit[0].detail.after.permissions).toContain('payments.confirm_manual');
    });

    it('never demotes or removes the accountable/last owner through membership updates', async () => {
      const w = await createMerchantWorld(t.db);
      const coOwner = await createUser(t.db);
      const co = await t.db.one(
        `INSERT INTO business_memberships(business_id, user_id, role, all_branches) VALUES ($1,$2,'OWNER',true) RETURNING id`,
        [w.businessId, coOwner.id],
      );
      const accountable = await t.db.one(`SELECT id FROM business_memberships WHERE business_id = $1 AND user_id = $2`, [w.businessId, w.owner.id]);
      const cc = await t.client().actAs(coOwner.id);
      for (const body of [{ status: 'REVOKED' }, { role: 'MANAGER' }, { permissions: [] }]) {
        const res = await cc.patch(`/v1/businesses/${w.businessId}/memberships/${accountable.id}`, body);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('LAST_OWNER_PROTECTED');
      }
      const owner = await t.client().actAs(w.owner.id);
      const demoted = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${co.id}`, { role: 'MANAGER' });
      expect(demoted.status).toBe(200);
      expect(demoted.body.data).toMatchObject({ role: 'MANAGER', allBranches: false });
      expect(demoted.body.data.permissions).not.toContain('memberships.manage');
      const row = await t.db.one(`SELECT owner_user_id FROM businesses WHERE id = $1`, [w.businessId]);
      expect(row.owner_user_id).toBe(w.owner.id);
      const owners = await t.db.one(`SELECT count(*)::int AS n FROM business_memberships WHERE business_id = $1 AND role = 'OWNER' AND status = 'ACTIVE'`, [w.businessId]);
      expect(owners.n).toBe(1);
    });

    it("revocation blocks the member's existing session on the next protected write (T-005)", async () => {
      const w = await createMerchantWorld(t.db);
      const mgr = await createUser(t.db);
      const m = await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', allBranches: true, permissions: ['branches.write'] });
      const mc = await t.client().actAs(mgr.id);
      expect((await mc.post(`/v1/businesses/${w.businessId}/branches`, branchInput({ name: 'Before' }), { idempotencyKey: true })).status).toBe(201);
      const owner = await t.client().actAs(w.owner.id);
      const res = await owner.patch(`/v1/businesses/${w.businessId}/memberships/${m.id}`, { status: 'REVOKED' });
      expect(res.body.data.status).toBe('REVOKED');
      const after = await mc.post(`/v1/businesses/${w.businessId}/branches`, branchInput({ name: 'After' }), { idempotencyKey: true });
      expect(after.status).toBe(404);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM branches WHERE business_id = $1 AND name = 'Before'`, [w.businessId])).n).toBe(1);
      const audit = await t.db.one(`SELECT action, detail FROM audit_events WHERE resource_id = $1`, [m.id]);
      expect(audit.action).toBe('membership.revoked');
      expect(audit.detail.targetUserId).toBe(mgr.id);
    });
  });
});
