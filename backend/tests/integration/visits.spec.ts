import { createTestApp, TestApp } from '../support/harness';
import { createUser } from '../support/factories/identity';
import {
  createCustomer,
  createExtraBranch,
  createLoyaltyWorld,
  createStaff,
  eventsOf,
  grantsOf,
  LoyaltyWorld,
  makeClosed,
  publishFundedMerchantChallenge,
} from '../support/factories/loyalty';
import { localDateOf } from '../../src/features/discovery/time-zone';

describe('BE-021 visit and experience verification', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const today = () => localDateOf(new Date(), 'Asia/Dubai');

  async function visitWorld() {
    const w = await createLoyaltyWorld(t);
    const staff = await createStaff(t, w, ['visits.verify']);
    const customer = await createCustomer(t);
    return { w, staff, customer };
  }

  async function issueCode(w: LoyaltyWorld, staff: { client: any }, branchId = w.branchId) {
    const res = await staff.client.post(`/v1/businesses/${w.businessId}/branches/${branchId}/visit-challenges`, undefined, { idempotencyKey: true });
    if (res.status !== 201) throw new Error(`createVisitChallenge ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data as { id: string; branchId: string; token: string; expiresAt: string; url: string };
  }

  const scan = (customer: { client: any }, token: string) => customer.client.post('/v1/visits/checkins', { challengeToken: token }, { idempotencyKey: true });
  const confirm = (w: LoyaltyWorld, staff: { client: any }, checkinId: string, body: unknown = { confirmed: true }) =>
    staff.client.post(`/v1/businesses/${w.businessId}/visits/${checkinId}/confirm`, body, { idempotencyKey: true });
  const proof = async (customer: { client: any }, purpose: 'VISIT' | 'EXPERIENCE') => {
    const res = await customer.client.post('/v1/me/visit-proofs', { purpose }, { idempotencyKey: true });
    if (res.status !== 201) throw new Error(`createVisitorProof ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data.token as string;
  };
  const stampsOf = (userId: string) => t.db.query(`SELECT * FROM stamps WHERE user_id = $1 ORDER BY awarded_at, id`, [userId]);

  it('uses the branch-local (Asia/Dubai) calendar day', () => {
    expect(localDateOf(new Date('2026-12-06T19:59:59Z'), 'Asia/Dubai')).toBe('2026-12-06');
    expect(localDateOf(new Date('2026-12-06T20:00:00Z'), 'Asia/Dubai')).toBe('2026-12-07');
  });

  describe('staff on-site challenge protocol', () => {
    it('scan creates a pending check-in only; staff confirmation awards one VISIT stamp', async () => {
      const { w, staff, customer } = await visitWorld();
      const code = await issueCode(w, staff);
      expect(code).toEqual({ id: expect.any(String), branchId: w.branchId, token: expect.any(String), expiresAt: expect.any(String), url: expect.any(String) });
      // A9: the QR link opens the customer app with the token in the fragment (never sent to a server).
      expect(code.url).toBe(`http://localhost:3000/visit#${code.token}`);
      expect(new Date(code.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(305_000); // 5 min TTL (DB clock tolerance)
      const stored = await t.db.one(`SELECT token_hash FROM visit_challenges WHERE id = $1`, [code.id]);
      expect(stored.token_hash).not.toBe(code.token);

      const pending = await scan(customer, code.token);
      expect(pending.status).toBe(201);
      expect(pending.body.data).toEqual({ id: expect.any(String), branchId: w.branchId, status: 'PENDING_CONFIRMATION', localDate: today() });
      expect(await stampsOf(customer.id)).toEqual([]); // possession of the code alone earns nothing

      const done = await confirm(w, staff, pending.body.data.id);
      expect(done.status).toBe(201);
      expect(done.body.data).toEqual({ ...pending.body.data, status: 'CONFIRMED', stampId: expect.any(String) });
      const stamps = await stampsOf(customer.id);
      expect(stamps).toHaveLength(1);
      expect(stamps[0]).toMatchObject({
        id: done.body.data.stampId,
        kind: 'VISIT',
        channel: 'VISIT',
        assurance: 'MERCHANT_CONFIRMED',
        business_id: w.businessId,
        program_id: w.programId,
        visit_checkin_id: pending.body.data.id,
        order_id: null,
      });
      expect(stamps[0].rule_snapshot.evidence).toMatchObject({ kind: 'VISIT', protocol: 'STAFF_CHALLENGE', verifiedBy: staff.id, localDate: today() });
      expect(JSON.stringify(stamps[0].rule_snapshot)).not.toMatch(/lat|lng|location/i);
      expect(await eventsOf(t.db, 'passport.stamp.awarded', 'userId', customer.id)).toHaveLength(1);
      expect(await t.db.query(`SELECT * FROM audit_events WHERE resource_id = $1 AND action = 'visit.confirmed'`, [pending.body.data.id])).toHaveLength(1);

      // Confirming again returns the confirmed check-in without a second stamp.
      const again = await confirm(w, staff, pending.body.data.id);
      expect(again.status).toBe(201);
      expect(again.body.data.stampId).toBe(done.body.data.stampId);
      expect(await stampsOf(customer.id)).toHaveLength(1);
      // The customer passport shows the visit stamp.
      const passport = await customer.client.get(`/v1/me/passport?programId=${w.programId}`);
      expect(passport.body.data.stamps.map((s: any) => s.kind)).toEqual(['VISIT']);
    });

    it('one visit stamp per customer, branch and local day; the next local day counts again', async () => {
      const { w, staff, customer } = await visitWorld();
      const first = await scan(customer, (await issueCode(w, staff)).token);
      await confirm(w, staff, first.body.data.id);

      const second = await scan(customer, (await issueCode(w, staff)).token);
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('VISIT_ALREADY_RECORDED');
      const viaProof = await staff.client.post(
        `/v1/businesses/${w.businessId}/visits`,
        { branchId: w.branchId, visitorProof: await proof(customer, 'VISIT') },
        { idempotencyKey: true },
      );
      expect(viaProof.status).toBe(409);
      expect(viaProof.body.error.code).toBe('VISIT_ALREADY_RECORDED');

      // Concurrent scans on a fresh day still create a single check-in row.
      const other = await createCustomer(t);
      const code = await issueCode(w, staff);
      const racing = await Promise.all([scan(other, code.token), scan(other, code.token), scan(other, code.token)]);
      expect(racing.every((r) => r.status === 201)).toBe(true);
      expect(new Set(racing.map((r) => r.body.data.id)).size).toBe(1);

      // Another branch of the same business is a separate visit.
      const branch2 = await createExtraBranch(t, w);
      const staff2 = await createStaff(t, w, ['visits.verify'], { branchIds: [branch2] });
      const atBranch2 = await scan(customer, (await issueCode(w, staff2, branch2)).token);
      expect(atBranch2.status).toBe(201);
      expect((await confirm(w, staff2, atBranch2.body.data.id)).body.data.status).toBe('CONFIRMED');
      expect(await stampsOf(customer.id)).toHaveLength(2);

      // Simulate the next branch-local day: the earlier visit belongs to yesterday.
      await t.db.exec(`UPDATE visit_checkins SET local_date = local_date - 1 WHERE id = $1`, [first.body.data.id]);
      const nextDay = await scan(customer, (await issueCode(w, staff)).token);
      expect(nextDay.status).toBe(201);
      expect((await confirm(w, staff, nextDay.body.data.id)).body.data.status).toBe('CONFIRMED');
      expect(await stampsOf(customer.id)).toHaveLength(3);
    });

    it('rejects stale, rotated and unknown codes; rejection lets the customer scan again', async () => {
      const { w, staff, customer } = await visitWorld();
      const unknown = await scan(customer, 'u'.repeat(43));
      expect(unknown.status).toBe(404);
      const old = await issueCode(w, staff);
      const fresh = await issueCode(w, staff); // rotation revokes the same staff member's earlier code
      const rotated = await scan(customer, old.token);
      expect(rotated.status).toBe(410);
      expect(rotated.body.error.code).toBe('QR_EXPIRED');
      await t.db.exec(`UPDATE visit_challenges SET expires_at = now() - interval '1 minute' WHERE id = $1`, [fresh.id]);
      expect((await scan(customer, fresh.token)).body.error.code).toBe('QR_EXPIRED');
      // Location data is not accepted as evidence.
      const gps = await customer.client.post('/v1/visits/checkins', { challengeToken: 'x'.repeat(43), lat: 23.13, lng: 53.77 }, { idempotencyKey: true });
      expect(gps.status).toBe(400);
      expect((await t.client().post('/v1/visits/checkins', { challengeToken: 'x'.repeat(43) }, { idempotencyKey: true })).status).toBe(401);

      const pending = await scan(customer, (await issueCode(w, staff)).token);
      const rejected = await confirm(w, staff, pending.body.data.id, { confirmed: false, reason: 'Customer not at the counter' });
      expect(rejected.status).toBe(201);
      expect(rejected.body.data.status).toBe('REJECTED');
      expect(rejected.body.data).not.toHaveProperty('stampId');
      expect(await stampsOf(customer.id)).toEqual([]);
      const afterReject = await confirm(w, staff, pending.body.data.id);
      expect(afterReject.status).toBe(409);
      expect(afterReject.body.error.code).toBe('CHECKIN_REJECTED');
      const rescan = await scan(customer, (await issueCode(w, staff)).token);
      expect(rescan.status).toBe(201);
      expect(rescan.body.data).toMatchObject({ id: pending.body.data.id, status: 'PENDING_CONFIRMATION' });

      // A pending request goes stale after the confirmation window.
      await t.db.exec(`UPDATE visit_checkins SET updated_at = now() - interval '31 minutes' WHERE id = $1`, [pending.body.data.id]);
      const stale = await confirm(w, staff, pending.body.data.id);
      expect(stale.status).toBe(410);
      expect(stale.body.error.code).toBe('CHECKIN_EXPIRED');
      expect(await stampsOf(customer.id)).toEqual([]);
    });

    it('requires visits.verify in branch scope, at an open branch, and never self-verification', async () => {
      const { w, staff, customer } = await visitWorld();
      const base = `/v1/businesses/${w.businessId}/branches/${w.branchId}/visit-challenges`;
      const outsider = await t.client().actAs((await createUser(t.db)).id);
      expect((await outsider.post(base, undefined, { idempotencyKey: true })).status).toBe(404);
      const cashier = await createStaff(t, w, ['rewards.redeem']);
      expect((await cashier.client.post(base, undefined, { idempotencyKey: true })).status).toBe(403);
      const branch2 = await createExtraBranch(t, w);
      const otherBranchStaff = await createStaff(t, w, ['visits.verify'], { branchIds: [branch2] });
      expect((await otherBranchStaff.client.post(base, undefined, { idempotencyKey: true })).status).toBe(403);

      const pending = await scan(customer, (await issueCode(w, staff)).token);
      expect((await confirm(w, cashier, pending.body.data.id)).status).toBe(403);
      expect((await confirm(w, otherBranchStaff, pending.body.data.id)).status).toBe(403);
      const elsewhere = await createLoyaltyWorld(t, { regionId: w.regionId, programId: w.programId });
      const foreignStaff = await createStaff(t, elsewhere, ['visits.verify']);
      expect((await confirm(elsewhere, foreignStaff, pending.body.data.id)).status).toBe(404);
      expect((await confirm(w, foreignStaff, pending.body.data.id)).status).toBe(404);

      // Closed branch: no new codes and no confirmations.
      await makeClosed(t.db, w.branchId);
      const closedCode = await staff.client.post(base, undefined, { idempotencyKey: true });
      expect(closedCode.status).toBe(422);
      expect(closedCode.body.error.code).toBe('BRANCH_CLOSED');
      const closedConfirm = await confirm(w, staff, pending.body.data.id);
      expect(closedConfirm.status).toBe(422);
      expect(closedConfirm.body.error.code).toBe('BRANCH_CLOSED');
      expect(await stampsOf(customer.id)).toEqual([]);

      // Staff scanning their own code cannot confirm their own visit.
      const own = await scan(otherBranchStaff, (await issueCode(w, otherBranchStaff, branch2)).token);
      expect(own.status).toBe(201);
      const self = await confirm(w, otherBranchStaff, own.body.data.id);
      expect(self.status).toBe(403);
      expect(self.body.error.code).toBe('SELF_VERIFICATION_DENIED');

      // Suspended business: verification stops.
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.businessId]);
      const suspended = await otherBranchStaff.client.post(`/v1/businesses/${w.businessId}/branches/${branch2}/visit-challenges`, undefined, {
        idempotencyKey: true,
      });
      expect(suspended.status).toBe(422);
      expect(suspended.body.error.code).toBe('BUSINESS_NOT_OPERATIONAL');
    });
  });

  describe('visitor proof fallback (staff-recorded)', () => {
    it('proofs are short-lived, single-use and stored hashed', async () => {
      const { w, staff, customer } = await visitWorld();
      const res = await customer.client.post('/v1/me/visit-proofs', { purpose: 'VISIT' }, { idempotencyKey: true });
      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({ token: expect.any(String), expiresAt: expect.any(String), purpose: 'VISIT' });
      expect(new Date(res.body.data.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(305_000); // 5 min TTL (DB clock tolerance)
      const rows = await t.db.query(`SELECT token_hash FROM visitor_proofs WHERE user_id = $1`, [customer.id]);
      expect(rows).toHaveLength(1);
      expect(rows[0].token_hash).not.toBe(res.body.data.token);
      expect((await t.client().post('/v1/me/visit-proofs', { purpose: 'VISIT' }, { idempotencyKey: true })).status).toBe(401);
      expect((await customer.client.post('/v1/me/visit-proofs', { purpose: 'GPS' }, { idempotencyKey: true })).status).toBe(400);

      const record = (visitorProof: string, by = staff) =>
        by.client.post(`/v1/businesses/${w.businessId}/visits`, { branchId: w.branchId, visitorProof }, { idempotencyKey: true });
      const recorded = await record(res.body.data.token);
      expect(recorded.status).toBe(201);
      expect(recorded.body.data).toEqual({ id: expect.any(String), branchId: w.branchId, status: 'CONFIRMED', localDate: today(), stampId: expect.any(String) });
      const stamps = await stampsOf(customer.id);
      expect(stamps).toHaveLength(1);
      expect(stamps[0].rule_snapshot.evidence).toMatchObject({ protocol: 'STAFF_CONFIRMATION', visitChallengeId: null });
      expect((await t.db.one(`SELECT proof_kind, confirmed_by FROM visit_checkins WHERE id = $1`, [recorded.body.data.id]))).toEqual({
        proof_kind: 'STAFF_CONFIRMATION',
        confirmed_by: staff.id,
      });

      // Replay of a consumed proof (e.g. at another business) fails; nothing more is recorded.
      const replay = await record(res.body.data.token);
      expect(replay.status).toBe(409);
      expect(replay.body.error.code).toBe('PROOF_ALREADY_USED');
      const other = await createLoyaltyWorld(t, { regionId: w.regionId, programId: w.programId });
      const otherStaff = await createStaff(t, other, ['visits.verify']);
      const elsewhere = await otherStaff.client.post(
        `/v1/businesses/${other.businessId}/visits`,
        { branchId: other.branchId, visitorProof: res.body.data.token },
        { idempotencyKey: true },
      );
      expect(elsewhere.body.error.code).toBe('PROOF_ALREADY_USED');

      // Concurrent use of one proof by two staff members: exactly one wins.
      const customer2 = await createCustomer(t);
      const shared = await proof(customer2, 'VISIT');
      const both = await Promise.all([
        record(shared),
        otherStaff.client.post(`/v1/businesses/${other.businessId}/visits`, { branchId: other.branchId, visitorProof: shared }, { idempotencyKey: true }),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await stampsOf(customer2.id)).toHaveLength(1);

      // Expired, unknown and wrong-purpose proofs.
      const customer3 = await createCustomer(t);
      const expiring = await proof(customer3, 'VISIT');
      await t.db.exec(`UPDATE visitor_proofs SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [customer3.id]);
      const expired = await record(expiring);
      expect(expired.status).toBe(410);
      expect(expired.body.error.code).toBe('QR_EXPIRED');
      expect((await record('z'.repeat(43))).status).toBe(404);
      expect((await record(await proof(customer3, 'EXPERIENCE'))).status).toBe(404);
      expect(await stampsOf(customer3.id)).toEqual([]);

      // Self-recording and a closed branch are refused.
      const selfProof = await proof(staff, 'VISIT');
      const self = await record(selfProof);
      expect(self.status).toBe(403);
      expect(self.body.error.code).toBe('SELF_VERIFICATION_DENIED');
      await makeClosed(t.db, w.branchId);
      const closed = await record(await proof(customer3, 'VISIT'));
      expect(closed.body.error.code).toBe('BRANCH_CLOSED');
    });
  });

  describe('experiences', () => {
    it('staff with experiences.verify record one EXPERIENCE stamp per occurrence', async () => {
      const w = await createLoyaltyWorld(t);
      const guide = await createStaff(t, w, ['experiences.verify']);
      const visitsOnly = await createStaff(t, w, ['visits.verify']);
      const customer = await createCustomer(t);
      const path = `/v1/businesses/${w.businessId}/experience-attendances`;
      const body = async (occurrenceKey: string, purpose: 'VISIT' | 'EXPERIENCE' = 'EXPERIENCE') => ({
        branchId: w.branchId,
        visitorProof: await proof(customer, purpose),
        experienceKey: 'falconry-demo',
        occurrenceKey,
      });

      expect((await visitsOnly.client.post(path, await body('2026-12-06T16:00'), { idempotencyKey: true })).status).toBe(403);
      expect((await guide.client.post(path, await body('2026-12-06T16:00', 'VISIT'), { idempotencyKey: true })).status).toBe(404);
      const created = await guide.client.post(path, await body('2026-12-06T16:00'), { idempotencyKey: true });
      expect(created.status).toBe(201);
      expect(created.body.data).toEqual({
        id: expect.any(String),
        businessId: w.businessId,
        programId: w.programId,
        kind: 'EXPERIENCE',
        channel: 'EXPERIENCE',
        status: 'ACTIVE',
        awardedAt: expect.any(String),
        assurance: 'MERCHANT_CONFIRMED',
      });
      const attendance = await t.db.one(`SELECT * FROM experience_attendances WHERE user_id = $1`, [customer.id]);
      expect(attendance).toMatchObject({ experience_key: `${w.businessId}:falconry-demo`, occurrence_key: '2026-12-06T16:00', confirmed_by: guide.id });

      const dup = await guide.client.post(path, await body('2026-12-06T16:00'), { idempotencyKey: true });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('EXPERIENCE_ALREADY_RECORDED');
      const nextOccurrence = await guide.client.post(path, await body('2026-12-07T16:00'), { idempotencyKey: true });
      expect(nextOccurrence.status).toBe(201);
      expect((await stampsOf(customer.id)).map((s) => s.kind)).toEqual(['EXPERIENCE', 'EXPERIENCE']);

      // Another merchant's identically named experience is a different experience.
      const other = await createLoyaltyWorld(t, { regionId: w.regionId, programId: w.programId });
      const otherGuide = await createStaff(t, other, ['experiences.verify']);
      const otherRes = await otherGuide.client.post(
        `/v1/businesses/${other.businessId}/experience-attendances`,
        { branchId: other.branchId, visitorProof: await proof(customer, 'EXPERIENCE'), experienceKey: 'falconry-demo', occurrenceKey: '2026-12-06T16:00' },
        { idempotencyKey: true },
      );
      expect(otherRes.status).toBe(201);

      // Branch outside the guide's scope, and a region without an active program.
      const branch2 = await createExtraBranch(t, w);
      const scoped = await guide.client.post(path, { ...(await body('x')), branchId: branch2 }, { idempotencyKey: true });
      expect(scoped.status).toBe(403);
      await t.db.exec(`UPDATE passport_programs SET active = false WHERE id = $1`, [w.programId]);
      const noProgram = await guide.client.post(path, await body('2026-12-08T16:00'), { idempotencyKey: true });
      expect(noProgram.status).toBe(422);
      expect(noProgram.body.error.code).toBe('INELIGIBLE');
      await t.db.exec(`UPDATE passport_programs SET active = true WHERE id = $1`, [w.programId]);
    });
  });

  it('confirmed visits feed VISIT challenges (passport event → progress → funded grant)', async () => {
    const { w, staff, customer } = await visitWorld();
    const { challengeId } = await publishFundedMerchantChallenge(w, { eligibleStampKinds: ['VISIT'], targetCount: 1 }, { kind: 'EXPERIENCE' });
    const pending = await scan(customer, (await issueCode(w, staff)).token);
    await t.drainOutbox();
    expect(await grantsOf(t.db, customer.id)).toEqual([]); // a pending scan is not a visit
    await confirm(w, staff, pending.body.data.id);
    await t.drainOutbox();
    const grants = await grantsOf(t.db, customer.id);
    expect(grants).toHaveLength(1);
    expect(grants[0].challenge_id).toBe(challengeId);
  });
});
