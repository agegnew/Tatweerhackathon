import { createTestApp, TestApp } from '../support/harness';
import { addRegionMember, createRegion, createUser } from '../support/factories/identity';
import { createPassportProgram, refundOrder } from '../support/factories/orders-fixtures';
import {
  challengeInput,
  createActiveReward,
  createCustomer,
  createLoyaltyWorld,
  createStaff,
  eventsOf,
  grantsOf,
  LoyaltyWorld,
  progressOf,
  publishFundedMerchantChallenge,
  purchase,
  redeliver,
} from '../support/factories/loyalty';
import { CHALLENGE_PROGRESS_CONSUMER } from '../../src/features/challenges/challenges.consumers';
import { CHALLENGES_END_JOB } from '../../src/features/challenges/challenges.service';

describe('BE-017 versioned challenges and eligibility', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const merchantPath = (w: LoyaltyWorld) => `/v1/businesses/${w.businessId}/challenges`;

  async function passportProgress(client: any, programId: string) {
    const res = await client.get(`/v1/me/passport?programId=${programId}`);
    expect(res.status).toBe(200);
    return res.body.data.challengeProgress as Array<{ challengeId: string; count: number; target: number; completed: boolean }>;
  }

  async function reserveAndRedeem(w: LoyaltyWorld, customer: { client: any }, grantId: string) {
    const r = await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true });
    expect(r.status).toBe(201);
    const staff = await createStaff(t, w, ['rewards.redeem']);
    const c = await staff.client.post(
      `/v1/businesses/${w.businessId}/reward-redemptions/${r.body.data.id}/confirm`,
      { redemptionToken: r.body.data.redemptionToken },
      { idempotencyKey: true },
    );
    expect(c.status).toBe(201);
  }

  describe('merchant challenge definitions', () => {
    it('creates scoped drafts, validates terms and requires an active funded reward to publish', async () => {
      const w = await createLoyaltyWorld(t);
      const body = challengeInput(w.programId, { targetCount: 3 });
      const key = `ch-${w.businessId}`;
      const created = await w.ownerClient.post(merchantPath(w), body, { idempotencyKey: key });
      expect(created.status).toBe(201);
      const c = created.body.data;
      expect(c).toEqual({
        id: expect.any(String),
        programId: w.programId,
        businessId: w.businessId,
        title: { en: 'Taste of Liwa (synthetic)', ar: 'تذوق ليوا' },
        rules: {
          eligibleStampKinds: ['PURCHASE'],
          eligibleBusinessIds: [w.businessId],
          targetCount: 3,
          allowedAssurance: ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'],
          allowHistoricalStamps: false,
          repeatable: false,
          ruleVersion: 1,
        },
        startsAt: body.startsAt,
        endsAt: body.endsAt,
        status: 'DRAFT',
      });
      const replay = await w.ownerClient.post(merchantPath(w), body, { idempotencyKey: key });
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(c.id);

      const bad = async (b: unknown, status: number, code: string) => {
        const r = await w.ownerClient.post(merchantPath(w), b, { idempotencyKey: true });
        expect({ status: r.status, code: r.body.error?.code }).toEqual({ status, code });
      };
      const other = await createLoyaltyWorld(t);
      await bad({ ...body, businessId: other.businessId }, 400, 'VALIDATION_ERROR');
      await bad(challengeInput(w.programId, { eligibleBusinessIds: [w.businessId, other.businessId], minimumDistinctBusinesses: 2 }), 422, 'INELIGIBLE');
      await bad(challengeInput(other.programId), 422, 'INELIGIBLE');
      await bad({ ...body, rules: { ...body.rules, repeatable: true } }, 400, 'VALIDATION_ERROR');
      await bad({ ...body, rules: { ...body.rules, cashbackMinor: 100 } }, 400, 'VALIDATION_ERROR');
      await bad({ ...body, endsAt: body.startsAt }, 400, 'VALIDATION_ERROR');
      await bad({ ...body, rules: { ...body.rules, minimumDistinctBusinesses: 4 } }, 400, 'VALIDATION_ERROR');

      // Scope: outsiders 404, members without rewards.manage 403; managers can read (rewards.read default).
      const outsider = await t.client().actAs((await createUser(t.db)).id);
      expect((await outsider.post(merchantPath(w), body, { idempotencyKey: true })).status).toBe(404);
      expect((await outsider.get(merchantPath(w))).status).toBe(404);
      const staff = await createStaff(t, w, ['rewards.redeem']);
      expect((await staff.client.post(merchantPath(w), body, { idempotencyKey: true })).status).toBe(403);
      expect((await staff.client.get(merchantPath(w))).status).toBe(403);
      const manager = await createStaff(t, w, [], { role: 'MANAGER' });
      const listed = await manager.client.get(merchantPath(w));
      expect(listed.status).toBe(200);
      expect(listed.body.data.map((x: any) => x.id)).toEqual([c.id]);
      expect((await other.ownerClient.post(`${merchantPath(other)}/${c.id}/publish`, undefined, { idempotencyKey: true })).status).toBe(404);
      expect((await other.ownerClient.patch(`${merchantPath(other)}/${c.id}`, challengeInput(other.programId))).status).toBe(404);

      // Drafts are not public.
      expect((await t.client().get(`/v1/challenges/${c.id}`)).status).toBe(404);

      // Publishing needs an ACTIVE funded reward linked to this version.
      const publish = () => w.ownerClient.post(`${merchantPath(w)}/${c.id}/publish`, undefined, { idempotencyKey: true });
      const unfunded = await publish();
      expect(unfunded.status).toBe(422);
      expect(unfunded.body.error.code).toBe('UNFUNDED_REWARD');
      const rewardId = await createActiveReward(w, { challengeId: c.id, quantityCap: 20 });
      await w.ownerClient.post(`/v1/businesses/${w.businessId}/rewards/${rewardId}/pause`, undefined, { idempotencyKey: true });
      expect((await publish()).body.error.code).toBe('UNFUNDED_REWARD');
      await w.ownerClient.post(`/v1/businesses/${w.businessId}/rewards/${rewardId}/activate`, undefined, { idempotencyKey: true });

      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.businessId]);
      expect((await publish()).body.error.code).toBe('BUSINESS_NOT_OPERATIONAL');
      await t.db.exec(`UPDATE businesses SET status = 'VERIFIED' WHERE id = $1`, [w.businessId]);

      const published = await publish();
      expect(published.status).toBe(201);
      expect(published.body.data.status).toBe('PUBLISHED');
      expect(published.body.data.rewardSummary).toMatch(/limited to 20 rewards \(20 remaining\), valid until \d{4}-\d{2}-\d{2}/);
      expect(JSON.stringify(published.body.data)).not.toContain('SIMULATED-MERCHANT-COMMITMENT');
      expect((await publish()).body.data.status).toBe('PUBLISHED');
      const audit = await t.db.query(`SELECT * FROM audit_events WHERE resource_id = $1 AND action = 'challenge.published'`, [c.id]);
      expect(audit).toHaveLength(1);
      expect(audit[0].detail).toMatchObject({ version: 1, scope: 'BUSINESS', rewardDefinitionIds: [rewardId] });

      const pub = await t.client().get(`/v1/challenges/${c.id}`);
      expect(pub.status).toBe(200);
      expect(pub.headers['cache-control']).toBe('public, max-age=60');
      expect(pub.body.data.status).toBe('PUBLISHED');
    });

    it('lists live public terms by region with keyset pagination', async () => {
      const region = await createRegion(t.db);
      const program = await createPassportProgram(t.db, { regionId: region.id });
      const a = await createLoyaltyWorld(t, { regionId: region.id, programId: program.id });
      const b = await createLoyaltyWorld(t, { regionId: region.id, programId: program.id });
      const first = await publishFundedMerchantChallenge(a, {}, {}, { startsAt: new Date(Date.now() - 3 * 3600_000) });
      const second = await publishFundedMerchantChallenge(b, {}, {}, { startsAt: new Date(Date.now() - 2 * 3600_000) });
      const draft = await a.ownerClient.post(merchantPath(a), challengeInput(program.id), { idempotencyKey: true });
      // A suspended merchant's challenge disappears from public discovery.
      const c = await createLoyaltyWorld(t, { regionId: region.id, programId: program.id });
      await publishFundedMerchantChallenge(c, {}, {}, { startsAt: new Date(Date.now() - 1 * 3600_000) });
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [c.businessId]);

      const page1 = await t.client().get(`/v1/challenges?regionId=${region.id}&limit=1`);
      expect(page1.status).toBe(200);
      expect(page1.headers['cache-control']).toBe('public, max-age=60');
      expect(page1.body.data.map((x: any) => x.id)).toEqual([first.challengeId]);
      const page2 = await t.client().get(`/v1/challenges?regionId=${region.id}&limit=1&cursor=${page1.body.page.nextCursor}`);
      expect(page2.body.data.map((x: any) => x.id)).toEqual([second.challengeId]);
      expect(page2.body.page.nextCursor).toBeNull();
      const all = await t.client().get(`/v1/challenges`);
      expect(all.body.data.map((x: any) => x.id)).not.toContain(draft.body.data.id);
      expect((await t.client().get(`/v1/challenges?cursor=not-a-cursor`)).status).toBe(400);
      expect((await t.client().get(`/v1/challenges?regionId=nope`)).status).toBe(400);
    });

    it('freezes published terms: edits draft a successor version; participants stay on the version they joined', async () => {
      const w = await createLoyaltyWorld(t);
      const { challengeId: v1, rewardDefinitionId: reward1 } = await publishFundedMerchantChallenge(w, { targetCount: 2 });
      const early = await createCustomer(t);
      await purchase(t, w, early.id);
      expect(await progressOf(t.db, v1, early.id)).toMatchObject({ qualifying_count: 1, completed_at: null });

      // Edit the published version → successor draft v2 (published v1 untouched).
      const edit = await w.ownerClient.patch(`${merchantPath(w)}/${v1}`, challengeInput(w.programId, { targetCount: 3 }, { title: 'Taste of Liwa v2' }));
      expect(edit.status).toBe(200);
      const v2 = edit.body.data.id;
      expect(v2).not.toBe(v1);
      expect(edit.body.data).toMatchObject({ status: 'DRAFT', rules: { targetCount: 3, ruleVersion: 2 }, title: { en: 'Taste of Liwa v2' } });
      const again = await w.ownerClient.patch(`${merchantPath(w)}/${v1}`, challengeInput(w.programId, { targetCount: 4 }, { title: 'Taste of Liwa v2' }));
      expect(again.body.data.id).toBe(v2);
      const inPlace = await w.ownerClient.patch(`${merchantPath(w)}/${v2}`, challengeInput(w.programId, { targetCount: 3 }, { title: 'Taste of Liwa v2' }));
      expect(inPlace.body.data).toMatchObject({ id: v2, rules: { targetCount: 3 } });
      const frozen = await t.client().get(`/v1/challenges/${v1}`);
      expect(frozen.body.data).toMatchObject({ status: 'PUBLISHED', rules: { targetCount: 2, ruleVersion: 1 }, title: { en: 'Taste of Liwa (synthetic)' } });
      const lineage = await t.db.query(`SELECT id, version, lineage_id, supersedes_id FROM challenges WHERE lineage_id = $1 ORDER BY version`, [v1]);
      expect(lineage).toEqual([
        { id: v1, version: 1, lineage_id: v1, supersedes_id: null },
        { id: v2, version: 2, lineage_id: v1, supersedes_id: v1 },
      ]);

      await createActiveReward(w, { challengeId: v2, title: 'v2 gift (synthetic)' });
      const pub2 = await w.ownerClient.post(`${merchantPath(w)}/${v2}/publish`, undefined, { idempotencyKey: true });
      expect(pub2.status).toBe(201);
      const live = await t.client().get(`/v1/challenges?regionId=${w.regionId}`);
      expect(live.body.data.map((x: any) => x.id)).toEqual([v2]);
      expect((await t.client().get(`/v1/challenges/${v1}`)).status).toBe(200);

      // The early participant completes under v1 terms (2), receiving v1's reward; a newcomer joins v2 (3).
      await purchase(t, w, early.id);
      const late = await createCustomer(t);
      await purchase(t, w, late.id);
      await purchase(t, w, late.id);
      const earlyGrants = await grantsOf(t.db, early.id);
      expect(earlyGrants.map((g) => g.reward_definition_id)).toEqual([reward1]);
      expect(await grantsOf(t.db, late.id)).toEqual([]);
      expect(await progressOf(t.db, v2, early.id)).toBeNull();
      expect(await progressOf(t.db, v1, late.id)).toBeNull();
      expect(await passportProgress(early.client, w.programId)).toEqual([{ challengeId: v1, count: 2, target: 2, completed: true }]);
      expect(await passportProgress(late.client, w.programId)).toEqual([{ challengeId: v2, count: 2, target: 3, completed: false }]);
      await purchase(t, w, late.id);
      expect((await grantsOf(t.db, late.id)).map((g) => g.challenge_id)).toEqual([v2]);

      // A third edit drafts v3 superseding the latest published version.
      const v3 = await w.ownerClient.patch(`${merchantPath(w)}/${v1}`, challengeInput(w.programId, { targetCount: 5 }));
      expect(v3.body.data.rules.ruleVersion).toBe(3);
      expect((await t.db.one(`SELECT supersedes_id FROM challenges WHERE id = $1`, [v3.body.data.id])).supersedes_id).toBe(v2);
      const changedProgram = await createPassportProgram(t.db, { regionId: w.regionId });
      const moved = await w.ownerClient.patch(`${merchantPath(w)}/${v2}`, challengeInput(changedProgram.id));
      expect(moved.status).toBe(422);
    });

    it('a fresh passport has no challenge progress', async () => {
      const w = await createLoyaltyWorld(t);
      const customer = await createCustomer(t);
      await customer.client.post('/v1/me/passports', { programId: w.programId }, { idempotencyKey: true });
      expect(await passportProgress(customer.client, w.programId)).toEqual([]);
    });
  });

  describe('progress from passport events', () => {
    it('redelivered and duplicate stamp events never double-count or double-grant', async () => {
      const w = await createLoyaltyWorld(t);
      const { challengeId, rewardDefinitionId } = await publishFundedMerchantChallenge(w, { targetCount: 2 });
      const customer = await createCustomer(t);
      await purchase(t, w, customer.id);
      const firstStampEvents = await eventsOf(t.db, 'passport.stamp.awarded', 'userId', customer.id);
      expect(firstStampEvents).toHaveLength(1);
      await redeliver(t, CHALLENGE_PROGRESS_CONSUMER, firstStampEvents.map((e) => e.id));
      await redeliver(t, CHALLENGE_PROGRESS_CONSUMER, firstStampEvents.map((e) => e.id));
      expect(await progressOf(t.db, challengeId, customer.id)).toMatchObject({ qualifying_count: 1, completed_at: null });

      await purchase(t, w, customer.id);
      const stampEvents = await eventsOf(t.db, 'passport.stamp.awarded', 'userId', customer.id);
      expect(stampEvents).toHaveLength(2);
      await redeliver(t, CHALLENGE_PROGRESS_CONSUMER, stampEvents.map((e) => e.id));
      await redeliver(t, CHALLENGE_PROGRESS_CONSUMER, [...stampEvents].reverse().map((e) => e.id));

      const progress = await progressOf(t.db, challengeId, customer.id);
      expect(progress).toMatchObject({ qualifying_count: 2 });
      expect(progress!.completed_at).not.toBeNull();
      expect(await grantsOf(t.db, customer.id)).toHaveLength(1);
      expect((await t.db.one(`SELECT issued_count FROM reward_definitions WHERE id = $1`, [rewardDefinitionId])).issued_count).toBe(1);
      const granted = await t.db.query(`SELECT * FROM outbox_events WHERE event_type = 'reward.granted' AND payload->>'userId' = $1`, [customer.id]);
      expect(granted).toHaveLength(1);
      const evidence = await t.db.query(`SELECT * FROM challenge_evidence WHERE challenge_id = $1 AND user_id = $2 AND active`, [challengeId, customer.id]);
      expect(evidence).toHaveLength(2);
      // A third purchase is recorded as progress but grants nothing more (non-repeatable, once per user+challenge).
      await purchase(t, w, customer.id);
      expect(await grantsOf(t.db, customer.id)).toHaveLength(1);
      expect(await passportProgress(customer.client, w.programId)).toEqual([{ challengeId, count: 2, target: 2, completed: true }]);
    });

    it('a stamp reversal below the threshold revokes an unredeemed grant (releasing a live reservation)', async () => {
      const w = await createLoyaltyWorld(t);
      const { challengeId, rewardDefinitionId } = await publishFundedMerchantChallenge(w, { targetCount: 2 });
      const customer = await createCustomer(t);
      const firstOrder = await purchase(t, w, customer.id);
      await purchase(t, w, customer.id);
      const [grant] = await grantsOf(t.db, customer.id);
      expect(grant.status).toBe('AVAILABLE');
      const reservation = await customer.client.post(`/v1/rewards/${grant.id}/reserve`, { businessId: w.businessId }, { idempotencyKey: true });
      expect(reservation.status).toBe(201);

      await refundOrder(t, firstOrder.orderId, { lines: [{ orderLineId: firstOrder.lineIds[0], amountMinor: 4500 }] });
      await t.drainOutbox();

      const revoked = await t.db.one(`SELECT status, status_reason, version FROM reward_grants WHERE id = $1`, [grant.id]);
      expect(revoked.status).toBe('REVOKED');
      expect(revoked.status_reason).toContain('1 of 2 qualifying stamps');
      expect((await t.db.one(`SELECT status FROM reward_redemptions WHERE id = $1`, [reservation.body.data.id])).status).toBe('RELEASED');
      expect(await progressOf(t.db, challengeId, customer.id)).toMatchObject({ qualifying_count: 1, completed_at: null });
      const revokedEvents = await eventsOf(t.db, 'reward.revoked', 'rewardGrantId', grant.id);
      expect(revokedEvents).toHaveLength(1);
      expect(revokedEvents[0].payload).toEqual({ rewardGrantId: grant.id, rewardDefinitionId, userId: customer.id, businessId: w.businessId });
      expect(await t.db.query(`SELECT * FROM notifications WHERE user_id = $1 AND deduplication_key LIKE 'tx:reward.revoked:%'`, [customer.id])).toHaveLength(1);

      // Reversal redelivered: nothing changes twice.
      const reversed = await eventsOf(t.db, 'passport.stamp.reversed', 'userId', customer.id);
      expect(reversed).toHaveLength(1);
      await redeliver(t, CHALLENGE_PROGRESS_CONSUMER, reversed.map((e) => e.id));
      expect(await eventsOf(t.db, 'reward.revoked', 'rewardGrantId', grant.id)).toHaveLength(1);
      expect((await t.db.one(`SELECT version FROM reward_grants WHERE id = $1`, [grant.id])).version).toBe(revoked.version);

      // The revoked grant cannot be used; the customer sees it as REVOKED.
      const reuse = await customer.client.post(`/v1/rewards/${grant.id}/reserve`, { businessId: w.businessId }, { idempotencyKey: true });
      expect(reuse.status).toBe(409);
      expect(reuse.body.error.code).toBe('REWARD_REVOKED');
      expect((await customer.client.get('/v1/me/rewards')).body.data[0].status).toBe('REVOKED');

      // Requalifying later does not mint a second grant for the same user and challenge.
      await purchase(t, w, customer.id);
      expect(await progressOf(t.db, challengeId, customer.id)).toMatchObject({ qualifying_count: 2 });
      expect(await grantsOf(t.db, customer.id)).toHaveLength(1);
      expect((await t.db.one(`SELECT issued_count FROM reward_definitions WHERE id = $1`, [rewardDefinitionId])).issued_count).toBe(1);
    });

    it('a redeemed grant is never clawed back: the lost qualification opens one exception for review', async () => {
      const w = await createLoyaltyWorld(t);
      const { challengeId } = await publishFundedMerchantChallenge(w, { targetCount: 1 });
      const customer = await createCustomer(t);
      const order = await purchase(t, w, customer.id);
      const [grant] = await grantsOf(t.db, customer.id);
      await reserveAndRedeem(w, customer, grant.id);

      await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[0], amountMinor: 4500 }] });
      await t.drainOutbox();
      expect((await t.db.one(`SELECT status FROM reward_grants WHERE id = $1`, [grant.id])).status).toBe('REDEEMED');
      expect(await progressOf(t.db, challengeId, customer.id)).toMatchObject({ qualifying_count: 0, completed_at: null });
      const exceptions = await t.db.query(`SELECT * FROM reward_grant_exceptions WHERE reward_grant_id = $1`, [grant.id]);
      expect(exceptions).toHaveLength(1);
      expect(exceptions[0]).toMatchObject({ kind: 'SPENT_GRANT_DISQUALIFIED', status: 'OPEN', business_id: w.businessId });
      expect(await eventsOf(t.db, 'reward.revoked', 'rewardGrantId', grant.id)).toHaveLength(0);
      const audits = await t.db.query(`SELECT * FROM audit_events WHERE resource_id = $1 AND action = 'reward.exception.spent_grant_disqualified'`, [grant.id]);
      expect(audits).toHaveLength(1);

      const reversed = await eventsOf(t.db, 'passport.stamp.reversed', 'userId', customer.id);
      await redeliver(t, CHALLENGE_PROGRESS_CONSUMER, reversed.map((e) => e.id));
      expect(await t.db.query(`SELECT * FROM reward_grant_exceptions WHERE reward_grant_id = $1`, [grant.id])).toHaveLength(1);
    });

    it('a partial refund that keeps the stamp but misses the version minimum spend revokes via refund.succeeded', async () => {
      const w = await createLoyaltyWorld(t);
      const { challengeId } = await publishFundedMerchantChallenge(w, { targetCount: 1, minimumNetMerchandiseMinor: 4000 });
      const customer = await createCustomer(t);
      const small = await purchase(t, w, customer.id, { amountMinor: 3000 });
      expect(await progressOf(t.db, challengeId, customer.id)).toBeNull();
      const order = await purchase(t, w, customer.id, { amountMinor: 4500 });
      const [grant] = await grantsOf(t.db, customer.id);
      expect(grant.status).toBe('AVAILABLE');
      expect(small.orderId).not.toBe(order.orderId);

      await refundOrder(t, order.orderId, { lines: [{ orderLineId: order.lineIds[0], amountMinor: 1000 }] });
      await t.drainOutbox();
      const stamp = await t.db.one(`SELECT status FROM stamps WHERE order_id = $1`, [order.orderId]);
      expect(stamp.status).toBe('ACTIVE'); // program minimum (1 fils) still met: the passport keeps the stamp
      expect((await t.db.one(`SELECT status FROM reward_grants WHERE id = $1`, [grant.id])).status).toBe('REVOKED');
      expect(await progressOf(t.db, challengeId, customer.id)).toMatchObject({ qualifying_count: 0, completed_at: null });
    });

    it('applies version windows: older stamps count only when the terms allow historical stamps', async () => {
      const w = await createLoyaltyWorld(t);
      const customer = await createCustomer(t);
      await purchase(t, w, customer.id);
      await t.db.exec(`UPDATE stamps SET awarded_at = now() - interval '10 days' WHERE user_id = $1`, [customer.id]);
      const strict = await publishFundedMerchantChallenge(w, { targetCount: 2, allowHistoricalStamps: false }, {}, { title: 'Strict' });
      const historic = await publishFundedMerchantChallenge(w, { targetCount: 2, allowHistoricalStamps: true }, {}, { title: 'Historic' });
      await purchase(t, w, customer.id);
      expect(await progressOf(t.db, strict.challengeId, customer.id)).toMatchObject({ qualifying_count: 1, completed_at: null });
      const h = await progressOf(t.db, historic.challengeId, customer.id);
      expect(h).toMatchObject({ qualifying_count: 2 });
      expect(new Date(h!.completed_at).getTime()).toBeGreaterThanOrEqual(new Date(Date.now() - 2 * 24 * 3600_000).getTime());
      expect((await grantsOf(t.db, customer.id)).map((g) => g.challenge_id)).toEqual([historic.challengeId]);
    });

    it('ended versions leave public discovery but keep historical terms and late in-window evidence', async () => {
      const w = await createLoyaltyWorld(t);
      const { challengeId } = await publishFundedMerchantChallenge(w, { targetCount: 1 });
      await t.db.exec(`UPDATE challenges SET ends_at = now() - interval '1 second' WHERE id = $1`, [challengeId]);
      await t.jobs.runNow(CHALLENGES_END_JOB);
      expect((await t.db.one(`SELECT status FROM challenges WHERE id = $1`, [challengeId])).status).toBe('ENDED');
      expect((await t.client().get(`/v1/challenges?regionId=${w.regionId}`)).body.data).toEqual([]);
      expect((await t.client().get(`/v1/challenges/${challengeId}`)).body.data.status).toBe('ENDED');
      const customer = await createCustomer(t);
      await purchase(t, w, customer.id);
      expect(await progressOf(t.db, challengeId, customer.id)).toBeNull(); // stamp after the window
      const republish = await w.ownerClient.post(`${merchantPath(w)}/${challengeId}/publish`, undefined, { idempotencyKey: true });
      expect(republish.status).toBe(409);
      expect(republish.body.error.code).toBe('CHALLENGE_NOT_DRAFT');
    });
  });

  describe('regional challenges', () => {
    it('are scoped to the region admin, may run unfunded and count distinct participating merchants', async () => {
      const region = await createRegion(t.db);
      const program = await createPassportProgram(t.db, { regionId: region.id });
      const a = await createLoyaltyWorld(t, { regionId: region.id, programId: program.id });
      const b = await createLoyaltyWorld(t, { regionId: region.id, programId: program.id });
      const outside = await createLoyaltyWorld(t, { regionId: region.id, programId: program.id });
      const admin = await createUser(t.db);
      await addRegionMember(t.db, { regionId: region.id, userId: admin.id });
      const adminClient = await t.client().actAs(admin.id);
      const base = `/v1/admin/regions/${region.id}/challenges`;
      const body = challengeInput(program.id, { eligibleBusinessIds: [a.businessId, b.businessId], minimumDistinctBusinesses: 2, targetCount: 2 }, { title: 'Liwa trail' });

      // Scope: other-region admin and merchants 404; region member without the permission 403.
      const elsewhere = await createRegion(t.db);
      const otherAdmin = await createUser(t.db);
      await addRegionMember(t.db, { regionId: elsewhere.id, userId: otherAdmin.id });
      expect((await (await t.client().actAs(otherAdmin.id)).post(base, body, { idempotencyKey: true })).status).toBe(404);
      expect((await a.ownerClient.post(base, body, { idempotencyKey: true })).status).toBe(404);
      const reviewer = await createUser(t.db);
      await addRegionMember(t.db, { regionId: region.id, userId: reviewer.id, role: 'REVIEWER' });
      expect((await (await t.client().actAs(reviewer.id)).post(base, body, { idempotencyKey: true })).status).toBe(403);
      const foreignProgram = await createPassportProgram(t.db, { regionId: elsewhere.id });
      expect((await adminClient.post(base, challengeInput(foreignProgram.id), { idempotencyKey: true })).body.error.code).toBe('INELIGIBLE');
      const foreignBiz = await createLoyaltyWorld(t);
      const badList = await adminClient.post(
        base,
        challengeInput(program.id, { eligibleBusinessIds: [a.businessId, foreignBiz.businessId] }),
        { idempotencyKey: true },
      );
      expect(badList.status).toBe(422);
      expect((await adminClient.post(base, { ...body, businessId: a.businessId }, { idempotencyKey: true })).status).toBe(400);

      const created = await adminClient.post(base, body, { idempotencyKey: true });
      expect(created.status).toBe(201);
      const id = created.body.data.id;
      expect(created.body.data).not.toHaveProperty('businessId');
      expect(created.body.data.rules).toMatchObject({ eligibleBusinessIds: [a.businessId, b.businessId], minimumDistinctBusinesses: 2 });
      expect((await (await t.client().actAs(otherAdmin.id)).post(`/v1/admin/regions/${elsewhere.id}/challenges/${id}/publish`, undefined, { idempotencyKey: true })).status).toBe(404);
      const published = await adminClient.post(`${base}/${id}/publish`, undefined, { idempotencyKey: true });
      expect(published.status).toBe(201);
      expect(published.body.data.status).toBe('PUBLISHED');
      expect(published.body.data).not.toHaveProperty('rewardSummary');

      // Participating merchant funds a reward for it; a non-participant cannot.
      const rewardA = await createActiveReward(a, { challengeId: id, title: 'Trail gift (synthetic)' });
      const refused = await outside.ownerClient.post(
        `/v1/businesses/${outside.businessId}/rewards`,
        { title: { en: 'x' }, kind: 'EXPERIENCE', terms: { redeemingBusinessIds: [outside.businessId], redemptionInstructions: 'x' }, quantityCap: 1, fundingReference: 'F', validUntil: new Date(Date.now() + 86400_000).toISOString(), challengeId: id },
        { idempotencyKey: true },
      );
      expect(refused.status).toBe(422);
      expect((await t.client().get(`/v1/challenges/${id}`)).body.data.rewardSummary).toContain('Trail gift (synthetic)');

      // Two purchases at A count once (distinct merchants); a non-participant's stamp never counts.
      const customer = await createCustomer(t);
      await purchase(t, a, customer.id);
      await purchase(t, a, customer.id);
      await purchase(t, outside, customer.id);
      expect(await progressOf(t.db, id, customer.id)).toMatchObject({ qualifying_count: 1, completed_at: null });
      expect(await passportProgress(customer.client, program.id)).toEqual([{ challengeId: id, count: 1, target: 2, completed: false }]);
      await purchase(t, b, customer.id);
      const done = await progressOf(t.db, id, customer.id);
      expect(done!.completed_at).not.toBeNull();
      expect((await grantsOf(t.db, customer.id)).map((g) => g.reward_definition_id)).toEqual([rewardA]);
      const audit = await t.db.query(`SELECT * FROM audit_events WHERE resource_id = $1 AND action = 'challenge.published'`, [id]);
      expect(audit[0]).toMatchObject({ region_id: region.id, actor_user_id: admin.id });
    });
  });
});
