import { randomUUID } from 'node:crypto';
import { createTestApp, TestApp } from '../support/harness';
import { createUser } from '../support/factories/identity';
import { contractProblems } from '../support/contract';
import {
  challengeInput,
  createActiveReward,
  createCustomer,
  createLoyaltyWorld,
  createStaff,
  eventsOf,
  grantsOf,
  LoyaltyWorld,
  publishFundedMerchantChallenge,
  purchase,
  rewardInput,
} from '../support/factories/loyalty';
import { REWARDS_EXPIRY_JOB } from '../../src/features/rewards/rewards.service';

describe('BE-018 funded rewards and atomic redemption', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  /** A world with a published 1-purchase challenge funded by a PRODUCT reward, and a customer holding one grant. */
  async function grantWorld(reward: Parameters<typeof publishFundedMerchantChallenge>[2] = {}) {
    const w = await createLoyaltyWorld(t);
    const { challengeId, rewardDefinitionId } = await publishFundedMerchantChallenge(w, { targetCount: 1 }, reward);
    const customer = await createCustomer(t);
    await purchase(t, w, customer.id);
    const [grant] = await grantsOf(t.db, customer.id);
    if (!grant) throw new Error('expected a grant');
    return { w, challengeId, rewardDefinitionId, customer, grantId: grant.id as string };
  }

  async function reserve(w: LoyaltyWorld, customer: { client: any }, grantId: string) {
    const res = await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true });
    if (res.status !== 201) throw new Error(`reserve failed ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data as { id: string; redemptionToken: string; expiresAt: string; status: string };
  }

  describe('merchant reward definitions', () => {
    it('creates DRAFT definitions with validated, kind-specific terms scoped to the business', async () => {
      const w = await createLoyaltyWorld(t);
      const path = `/v1/businesses/${w.businessId}/rewards`;
      const body = rewardInput(w.businessId, { eligibleVariantIds: [w.variantId], quantityCap: 5 });
      const key = `reward-${randomUUID()}`;
      const created = await w.ownerClient.post(path, body, { idempotencyKey: key });
      expect(created.status).toBe(201);
      expect(created.body.data).toEqual({
        id: expect.any(String),
        title: { en: 'Small coffee gift (synthetic)' },
        kind: 'PRODUCT',
        terms: {
          eligibleVariantIds: [w.variantId],
          redeemingBusinessIds: [w.businessId],
          redemptionInstructions: expect.any(String),
        },
        quantityCap: 5,
        fundingReference: 'SIMULATED-MERCHANT-COMMITMENT-001',
        validUntil: body.validUntil,
        status: 'DRAFT',
        issuedCount: 0,
      });
      const replay = await w.ownerClient.post(path, body, { idempotencyKey: key });
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(created.body.data.id);

      const bad = async (b: unknown, status: number, code: string) => {
        const r = await w.ownerClient.post(path, b, { idempotencyKey: true });
        expect({ status: r.status, code: r.body.error?.code }).toEqual({ status, code });
      };
      await bad(rewardInput(w.businessId, { kind: 'DISCOUNT' }), 422, 'INVALID_REWARD_TERMS');
      await bad(rewardInput(w.businessId, { kind: 'DISCOUNT', discountMinor: 500, discountPercentBps: 1000 }), 422, 'INVALID_REWARD_TERMS');
      await bad(rewardInput(w.businessId, { kind: 'DISCOUNT', discountMinor: 0 }), 422, 'INVALID_REWARD_TERMS');
      await bad(rewardInput(w.businessId, { kind: 'PRODUCT' }), 422, 'INVALID_REWARD_TERMS');
      await bad(rewardInput(w.businessId, { kind: 'EXPERIENCE', discountMinor: 100 }), 422, 'INVALID_REWARD_TERMS');
      await bad(rewardInput(w.businessId, { eligibleVariantIds: [randomUUID()] }), 422, 'INVALID_REWARD_TERMS');
      await bad(rewardInput(w.businessId, { eligibleVariantIds: [w.variantId], validUntil: new Date(Date.now() - 1000) }), 422, 'INELIGIBLE');
      const other = await createLoyaltyWorld(t);
      await bad({ ...body, terms: { ...body.terms, redeemingBusinessIds: [other.businessId] } }, 422, 'INELIGIBLE');
      await bad({ ...body, terms: { ...body.terms, eligibleVariantIds: [other.variantId] } }, 422, 'INVALID_REWARD_TERMS');
      await bad({ ...body, cashValueMinor: 100 }, 400, 'VALIDATION_ERROR');
      await bad({ ...body, quantityCap: 0 }, 400, 'VALIDATION_ERROR');
      const ok = await w.ownerClient.post(path, rewardInput(w.businessId, { kind: 'DISCOUNT', discountPercentBps: 1500 }), { idempotencyKey: true });
      expect(ok.status).toBe(201);
      expect(ok.body.data.terms.discountPercentBps).toBe(1500);

      // Scope: non-member 404, staff/manager without rewards.manage 403.
      const outsider = await t.client().actAs((await createUser(t.db)).id);
      expect((await outsider.post(path, body, { idempotencyKey: true })).status).toBe(404);
      const staff = await createStaff(t, w, ['rewards.redeem']);
      expect((await staff.client.post(path, body, { idempotencyKey: true })).status).toBe(403);
      const manager = await createStaff(t, w, [], { role: 'MANAGER' });
      expect((await manager.client.post(path, body, { idempotencyKey: true })).status).toBe(403);
      // Manager default includes rewards.read: list visible, with management fields.
      const listed = await manager.client.get(`/v1/businesses/${w.businessId}/management/rewards?limit=1`);
      expect(listed.status).toBe(200);
      expect(listed.body.data).toHaveLength(1);
      expect(listed.body.data[0]).toHaveProperty('fundingReference');
      expect(listed.body.page.nextCursor).toEqual(expect.any(String));
      const page2 = await manager.client.get(`/v1/businesses/${w.businessId}/management/rewards?limit=10&cursor=${listed.body.page.nextCursor}`);
      expect(page2.body.data.map((d: any) => d.id)).not.toContain(listed.body.data[0].id);
      expect((await staff.client.get(`/v1/businesses/${w.businessId}/management/rewards`)).status).toBe(403);
      expect((await outsider.get(`/v1/businesses/${w.businessId}/management/rewards`)).status).toBe(404);
    });

    it('edits only drafts, activates funded capacity, pauses and audits', async () => {
      const w = await createLoyaltyWorld(t);
      const base = `/v1/businesses/${w.businessId}/rewards`;
      const created = await w.ownerClient.post(base, rewardInput(w.businessId, { eligibleVariantIds: [w.variantId], fundingReference: '   ' }), {
        idempotencyKey: true,
      });
      const id = created.body.data.id;
      const edited = await w.ownerClient.patch(`${base}/${id}`, rewardInput(w.businessId, { eligibleVariantIds: [w.variantId], quantityCap: 7, fundingReference: '  ' }));
      expect(edited.status).toBe(200);
      expect(edited.body.data.quantityCap).toBe(7);

      // B9: rewards are earned only by completing a challenge, so an unlinked reward cannot be activated.
      const unlinked = await w.ownerClient.post(`${base}/${id}/activate`, undefined, { idempotencyKey: true });
      expect(unlinked.status).toBe(422);
      expect(unlinked.body.error.code).toBe('REWARD_NEEDS_CHALLENGE');
      expect(unlinked.body.error.details).toEqual([{ field: 'challengeId' }]);
      expect((await t.db.one(`SELECT status FROM reward_definitions WHERE id = $1`, [id])).status).toBe('DRAFT');
      const challenge = await w.ownerClient.post(`/v1/businesses/${w.businessId}/challenges`, challengeInput(w.programId), { idempotencyKey: true });
      expect(challenge.status).toBe(201);
      const challengeId = challenge.body.data.id as string;
      const linked = await w.ownerClient.patch(
        `${base}/${id}`,
        rewardInput(w.businessId, { challengeId, eligibleVariantIds: [w.variantId], quantityCap: 7, fundingReference: '  ' }),
      );
      expect(linked.status).toBe(200);
      expect(linked.body.data.challengeId).toBe(challengeId);

      const unfunded = await w.ownerClient.post(`${base}/${id}/activate`, undefined, { idempotencyKey: true });
      expect(unfunded.status).toBe(422);
      expect(unfunded.body.error.code).toBe('UNFUNDED_REWARD');
      await w.ownerClient.patch(`${base}/${id}`, rewardInput(w.businessId, { challengeId, eligibleVariantIds: [w.variantId], quantityCap: 7 }));

      // Unverified business cannot activate.
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.businessId]);
      const suspended = await w.ownerClient.post(`${base}/${id}/activate`, undefined, { idempotencyKey: true });
      expect(suspended.status).toBe(422);
      expect(suspended.body.error.code).toBe('BUSINESS_NOT_OPERATIONAL');
      await t.db.exec(`UPDATE businesses SET status = 'VERIFIED' WHERE id = $1`, [w.businessId]);

      const active = await w.ownerClient.post(`${base}/${id}/activate`, undefined, { idempotencyKey: true });
      expect(active.status).toBe(201);
      expect(active.body.data.status).toBe('ACTIVE');
      const audit = await t.db.query(`SELECT * FROM audit_events WHERE resource_id = $1 AND action = 'reward.activated'`, [id]);
      expect(audit).toHaveLength(1);
      expect(audit[0].detail).toMatchObject({ quantityCap: 7, fundingReference: 'SIMULATED-MERCHANT-COMMITMENT-001' });

      const locked = await w.ownerClient.patch(`${base}/${id}`, rewardInput(w.businessId, { challengeId, eligibleVariantIds: [w.variantId], quantityCap: 9 }));
      expect(locked.status).toBe(409);
      expect(locked.body.error.code).toBe('REWARD_NOT_DRAFT');

      const paused = await w.ownerClient.post(`${base}/${id}/pause`, undefined, { idempotencyKey: true });
      expect(paused.status).toBe(201);
      expect(paused.body.data.status).toBe('PAUSED');
      expect((await w.ownerClient.post(`${base}/${id}/pause`, undefined, { idempotencyKey: true })).body.data.status).toBe('PAUSED');
      const resumed = await w.ownerClient.post(`${base}/${id}/activate`, undefined, { idempotencyKey: true });
      expect(resumed.body.data.status).toBe('ACTIVE');

      const draft = await w.ownerClient.post(base, rewardInput(w.businessId, { eligibleVariantIds: [w.variantId] }), { idempotencyKey: true });
      const pauseDraft = await w.ownerClient.post(`${base}/${draft.body.data.id}/pause`, undefined, { idempotencyKey: true });
      expect(pauseDraft.status).toBe(409);

      const other = await createLoyaltyWorld(t);
      expect((await other.ownerClient.post(`/v1/businesses/${other.businessId}/rewards/${id}/activate`, undefined, { idempotencyKey: true })).status).toBe(404);
      expect((await other.ownerClient.post(`/v1/businesses/${w.businessId}/rewards/${id}/pause`, undefined, { idempotencyKey: true })).status).toBe(404);
    });

    it('rejects linking a reward to another business’s challenge', async () => {
      const a = await createLoyaltyWorld(t);
      const b = await createLoyaltyWorld(t, { regionId: a.regionId, programId: a.programId });
      const { challengeId } = await publishFundedMerchantChallenge(a, { targetCount: 1 });
      const res = await b.ownerClient.post(`/v1/businesses/${b.businessId}/rewards`, rewardInput(b.businessId, { eligibleVariantIds: [b.variantId], challengeId }), {
        idempotencyKey: true,
      });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('INELIGIBLE');
    });
  });

  describe('grant issuance', () => {
    it('issues one funded grant on completion with frozen terms and lists it for the owner only', async () => {
      const { w, customer, grantId, rewardDefinitionId, challengeId } = await grantWorld();
      const def = await t.db.one(`SELECT * FROM reward_definitions WHERE id = $1`, [rewardDefinitionId]);
      expect(def.issued_count).toBe(1);
      const grant = await t.db.one(`SELECT * FROM reward_grants WHERE id = $1`, [grantId]);
      expect(grant).toMatchObject({ status: 'AVAILABLE', challenge_id: challengeId, user_id: customer.id });
      expect(new Date(grant.expires_at).toISOString()).toBe(new Date(def.valid_until).toISOString());
      expect(grant.terms_snapshot).toMatchObject({ rewardDefinitionId, businessId: w.businessId, kind: 'PRODUCT', evidenceStampIds: [expect.any(String)] });
      expect(await t.db.query(`SELECT * FROM reward_grant_evidence WHERE reward_grant_id = $1`, [grantId])).toHaveLength(1);

      const events = await eventsOf(t.db, 'reward.granted', 'rewardGrantId', grantId);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toEqual({ rewardGrantId: grantId, rewardDefinitionId, userId: customer.id, businessId: w.businessId });
      // Transactional notice delivered by the notifications consumer.
      expect(await t.db.query(`SELECT * FROM notifications WHERE user_id = $1 AND deduplication_key LIKE 'tx:reward.granted:%'`, [customer.id])).toHaveLength(1);

      const mine = await customer.client.get('/v1/me/rewards');
      expect(mine.status).toBe(200);
      expect(mine.body.data).toEqual([
        {
          id: grantId,
          definition: {
            id: rewardDefinitionId,
            challengeId,
            title: { en: 'Small coffee gift (synthetic)' },
            kind: 'PRODUCT',
            terms: expect.objectContaining({ redeemingBusinessIds: [w.businessId] }),
            quantityCap: 20,
            validUntil: expect.any(String),
            status: 'ACTIVE',
          },
          status: 'AVAILABLE',
          expiresAt: expect.any(String),
          version: 1,
        },
      ]);
      expect(JSON.stringify(mine.body)).not.toContain('fundingReference');
      expect(mine.headers['cache-control']).toContain('no-store');
      const stranger = await createCustomer(t);
      expect((await stranger.client.get('/v1/me/rewards')).body.data).toEqual([]);
      expect((await t.client().get('/v1/me/rewards')).status).toBe(401);

      // Terms snapshot survives later definition changes.
      await t.db.exec(`UPDATE reward_definitions SET title_en = 'Renamed' WHERE id = $1`, [rewardDefinitionId]);
      expect((await customer.client.get('/v1/me/rewards')).body.data[0].definition.title).toEqual({ en: 'Small coffee gift (synthetic)' });
    });

    it('never issues beyond the quantity cap under concurrent completions', async () => {
      const { ChallengeProgressService } = await import('../../src/features/challenges/challenge-progress.service');
      const { PassportService } = await import('../../src/features/passport/passport.service');
      const progress = t.app.get(ChallengeProgressService);
      const passports = t.app.get(PassportService);
      const w = await createLoyaltyWorld(t);
      const { rewardDefinitionId } = await publishFundedMerchantChallenge(w, { targetCount: 1 }, { quantityCap: 2 });
      const customers = await Promise.all([1, 2, 3, 4, 5].map(() => createUser(t.db)));
      for (const c of customers) {
        const order = await purchase(t, w, c.id, { publish: false, drain: false });
        await passports.awardPurchaseStamps(order.orderId); // stamp exists; challenge evaluation not yet run
      }
      const results = await Promise.all(customers.map((c) => progress.evaluateUser(c.id, w.programId)));
      const outcomes = results.flat().flatMap((r) => r.grants ?? []).map((g) => g.outcome).sort();
      expect(outcomes).toEqual(['CAPACITY_EXHAUSTED', 'CAPACITY_EXHAUSTED', 'CAPACITY_EXHAUSTED', 'GRANTED', 'GRANTED']);
      await t.drainOutbox(); // stamp events redelivered to the consumer: no extra grants
      const def = await t.db.one(`SELECT issued_count, quantity_cap FROM reward_definitions WHERE id = $1`, [rewardDefinitionId]);
      expect(def).toEqual({ issued_count: 2, quantity_cap: 2 });
      expect((await t.db.one(`SELECT count(*)::int AS n FROM reward_grants WHERE reward_definition_id = $1`, [rewardDefinitionId])).n).toBe(2);
      // Completed users without capacity keep their (historical) completion; the disclosure shows exhaustion.
      const done = await t.db.one(
        `SELECT count(*)::int AS n FROM challenge_progress WHERE user_id = ANY($1::uuid[]) AND completed_at IS NOT NULL`,
        [customers.map((c) => c.id)],
      );
      expect(done.n).toBe(5);
    });
  });

  describe('redemption', () => {
    it('reserves once, confirms once at the redeeming business and records a free benefit without commerce', async () => {
      const { w, customer, grantId, rewardDefinitionId } = await grantWorld();
      const counts = async () =>
        t.db.one(
          `SELECT (SELECT count(*) FROM checkouts WHERE business_id = $1)::int AS checkouts, (SELECT count(*) FROM orders WHERE business_id = $1)::int AS orders,
                  (SELECT count(*) FROM payment_attempts pa JOIN checkouts c ON c.id = pa.checkout_id WHERE c.business_id = $1)::int AS payments,
                  (SELECT count(*) FROM stamps WHERE business_id = $1)::int AS stamps,
                  (SELECT count(*) FROM inventory_movements m JOIN inventory_balances ib ON ib.id = m.inventory_id WHERE ib.business_id = $1)::int AS movements`,
          [w.businessId],
        );
      const before = await counts();

      // Two devices reserve simultaneously: one reservation.
      const attempts = await Promise.all(
        [1, 2, 3].map(() => customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true })),
      );
      const won = attempts.filter((r) => r.status === 201);
      expect(won).toHaveLength(1);
      for (const r of attempts.filter((x) => x.status !== 201)) {
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('REWARD_ALREADY_RESERVED');
      }
      const reservation = won[0].body.data;
      expect(reservation).toEqual({
        id: expect.any(String),
        rewardGrantId: grantId,
        businessId: w.businessId,
        status: 'RESERVED',
        expiresAt: expect.any(String),
        // B8: what is being redeemed, from the grant's frozen terms.
        reward: { title: { en: 'Small coffee gift (synthetic)' }, kind: 'PRODUCT' },
        redemptionToken: expect.any(String),
      });
      expect(contractProblems('Redemption', reservation)).toEqual([]);
      expect(reservation.redemptionToken.length).toBeGreaterThanOrEqual(32);
      expect(new Date(reservation.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(305_000); // 5 min TTL (DB clock tolerance)
      const stored = await t.db.one(`SELECT token_hash FROM reward_redemptions WHERE id = $1`, [reservation.id]);
      expect(stored.token_hash).not.toContain(reservation.redemptionToken);
      expect((await customer.client.get('/v1/me/rewards')).body.data[0].status).toBe('RESERVED');

      // Staff scope: other business → 404 on both paths; same business without rewards.redeem → 403.
      const other = await createLoyaltyWorld(t, { regionId: w.regionId });
      const foreignStaff = await createStaff(t, other, ['rewards.redeem']);
      const confirmPath = `/v1/businesses/${w.businessId}/reward-redemptions/${reservation.id}/confirm`;
      const body = { redemptionToken: reservation.redemptionToken };
      expect((await foreignStaff.client.post(confirmPath, body, { idempotencyKey: true })).status).toBe(404);
      expect(
        (await foreignStaff.client.post(`/v1/businesses/${other.businessId}/reward-redemptions/${reservation.id}/confirm`, body, { idempotencyKey: true }))
          .status,
      ).toBe(404);
      const plainStaff = await createStaff(t, w, []);
      expect((await plainStaff.client.post(confirmPath, body, { idempotencyKey: true })).status).toBe(403);
      const staff = await createStaff(t, w, ['rewards.redeem']);
      const wrong = await staff.client.post(confirmPath, { redemptionToken: 'x'.repeat(43) }, { idempotencyKey: true });
      expect(wrong.status).toBe(422);
      expect(wrong.body.error.code).toBe('INVALID_REDEMPTION_TOKEN');
      // The customer cannot confirm their own reward even with merchant access to another business.
      expect((await customer.client.post(confirmPath, body, { idempotencyKey: true })).status).toBe(404);

      // Two staff confirm simultaneously: exactly one redemption.
      const staff2 = await createStaff(t, w, ['rewards.redeem']);
      const confirms = await Promise.all([
        staff.client.post(confirmPath, body, { idempotencyKey: true }),
        staff2.client.post(confirmPath, body, { idempotencyKey: true }),
        staff.client.post(confirmPath, body, { idempotencyKey: true }),
      ]);
      const confirmed = confirms.filter((r) => r.status === 201);
      expect(confirmed).toHaveLength(1);
      expect(confirmed[0].body.data).toEqual({
        id: reservation.id,
        rewardGrantId: grantId,
        businessId: w.businessId,
        status: 'CONFIRMED',
        expiresAt: expect.any(String),
        reward: { title: { en: 'Small coffee gift (synthetic)' }, kind: 'PRODUCT' },
      });
      for (const r of confirms.filter((x) => x.status !== 201)) {
        expect(r.status).toBe(409);
        expect(r.body.error.code).toBe('REWARD_ALREADY_USED');
      }
      const grant = await t.db.one(`SELECT status, version FROM reward_grants WHERE id = $1`, [grantId]);
      expect(grant).toEqual({ status: 'REDEEMED', version: 3 });
      const redeemedEvents = await eventsOf(t.db, 'reward.redeemed', 'rewardGrantId', grantId);
      expect(redeemedEvents).toHaveLength(1);
      expect(redeemedEvents[0].payload).toEqual({ rewardGrantId: grantId, rewardDefinitionId, userId: customer.id, businessId: w.businessId });
      expect(await t.db.query(`SELECT * FROM audit_events WHERE resource_id = $1 AND action = 'reward.redemption.confirmed'`, [reservation.id])).toHaveLength(1);
      // Free PRODUCT benefit: no checkout, order, payment, purchase stamp or stock movement was fabricated.
      expect(await counts()).toEqual(before);

      // Spent: cannot reserve or cancel again.
      const again = await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('REWARD_ALREADY_USED');
      const cancel = await customer.client.post(`/v1/reward-redemptions/${reservation.id}/cancel`, undefined, { idempotencyKey: true });
      expect(cancel.status).toBe(409);
      await t.drainOutbox();
      expect(await t.db.query(`SELECT * FROM notifications WHERE user_id = $1 AND deduplication_key LIKE 'tx:reward.redeemed:%'`, [customer.id])).toHaveLength(1);
    });

    it('B8: the owner and the redeeming business read a redemption with its reward summary, never the proof', async () => {
      const { w, customer, grantId } = await grantWorld({ title: 'Free cardamom coffee (synthetic)' });
      const reward = { title: { en: 'Free cardamom coffee (synthetic)' }, kind: 'PRODUCT' };
      const first = await reserve(w, customer, grantId);
      const own = await customer.client.get(`/v1/reward-redemptions/${first.id}`);
      expect(own.status).toBe(200);
      expect(own.body.data).toEqual({ id: first.id, rewardGrantId: grantId, businessId: w.businessId, status: 'RESERVED', expiresAt: first.expiresAt, reward });
      expect(contractProblems('Redemption', own.body.data)).toEqual([]);

      // The counter sees what a scanned code is for before confirming: same summary, never the proof or the customer.
      const staff = await createStaff(t, w, ['rewards.redeem']);
      const counterPath = `/v1/businesses/${w.businessId}/reward-redemptions/${first.id}`;
      const counter = await staff.client.get(counterPath);
      expect(counter.status).toBe(200);
      expect(counter.body.data).toEqual(own.body.data);
      expect(JSON.stringify(counter.body)).not.toContain(first.redemptionToken);
      expect(JSON.stringify(counter.body)).not.toContain(customer.id);
      expect((await (await createStaff(t, w, [])).client.get(counterPath)).status).toBe(403);
      const other = await createLoyaltyWorld(t, { regionId: w.regionId });
      expect((await other.ownerClient.get(`/v1/businesses/${other.businessId}/reward-redemptions/${first.id}`)).status).toBe(404);
      expect((await (await createCustomer(t)).client.get(`/v1/reward-redemptions/${first.id}`)).status).toBe(404);
      expect((await customer.client.get(counterPath)).status).toBe(404);
      expect([400, 404]).toContain((await customer.client.get('/v1/reward-redemptions/not-a-uuid')).status);

      // Cancel carries the summary too; the read follows the stored status.
      const cancelled = await customer.client.post(`/v1/reward-redemptions/${first.id}/cancel`, undefined, { idempotencyKey: true });
      expect(cancelled.status).toBe(201);
      expect(cancelled.body.data).toMatchObject({ id: first.id, status: 'RELEASED', reward });
      expect((await customer.client.get(`/v1/reward-redemptions/${first.id}`)).body.data.status).toBe('RELEASED');

      // A RESERVED proof past its expiry reads EXPIRED before the expiry job records it (reads never write).
      const second = await reserve(w, customer, grantId);
      await t.db.exec(
        `UPDATE reward_redemptions SET created_at = now() - interval '20 minutes', expires_at = now() - interval '1 minute' WHERE id = $1`,
        [second.id],
      );
      expect((await customer.client.get(`/v1/reward-redemptions/${second.id}`)).body.data.status).toBe('EXPIRED');
      expect((await staff.client.get(`/v1/businesses/${w.businessId}/reward-redemptions/${second.id}`)).body.data.status).toBe('EXPIRED');
      expect((await t.db.one(`SELECT status FROM reward_redemptions WHERE id = $1`, [second.id])).status).toBe('RESERVED');
    });

    it('enforces ownership, merchant eligibility, self-dealing and staff branch coverage', async () => {
      const { w, customer, grantId } = await grantWorld();
      const stranger = await createCustomer(t);
      expect((await stranger.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true })).status).toBe(404);
      const other = await createLoyaltyWorld(t, { regionId: w.regionId });
      const elsewhere = await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: other.businessId }, { idempotencyKey: true });
      expect(elsewhere.status).toBe(422);
      expect(elsewhere.body.error.code).toBe('INELIGIBLE');
      expect((await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId, amountMinor: 1 }, { idempotencyKey: true })).status).toBe(400);
      expect((await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

      // Suspended merchant: no new reservation.
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.businessId]);
      expect((await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true })).body.error.code).toBe(
        'BUSINESS_NOT_OPERATIONAL',
      );
      await t.db.exec(`UPDATE businesses SET status = 'VERIFIED' WHERE id = $1`, [w.businessId]);

      const r = await reserve(w, customer, grantId);
      expect((await stranger.client.post(`/v1/reward-redemptions/${r.id}/cancel`, undefined, { idempotencyKey: true })).status).toBe(404);
      const confirmPath = `/v1/businesses/${w.businessId}/reward-redemptions/${r.id}/confirm`;
      // The customer is also a staff member of the business: cannot confirm their own reward.
      await t.db.exec(`INSERT INTO business_memberships(business_id, user_id, role, permissions, all_branches) VALUES ($1,$2,'STAFF',$3,true)`, [
        w.businessId,
        customer.id,
        ['rewards.redeem'],
      ]);
      const self = await customer.client.post(confirmPath, { redemptionToken: r.redemptionToken }, { idempotencyKey: true });
      expect(self.status).toBe(403);
      expect(self.body.error.code).toBe('SELF_VERIFICATION_DENIED');
      // Staff whose membership covers no active branch cannot confirm at the counter.
      const branchless = await createStaff(t, w, ['rewards.redeem'], { branchIds: [] });
      expect((await branchless.client.post(confirmPath, { redemptionToken: r.redemptionToken }, { idempotencyKey: true })).status).toBe(403);
    });

    it('cancel releases a live reservation; an expired reservation releases via the job; an expired grant is not revived', async () => {
      const { w, customer, grantId } = await grantWorld();
      const staff = await createStaff(t, w, ['rewards.redeem']);
      const first = await reserve(w, customer, grantId);
      const cancelled = await customer.client.post(`/v1/reward-redemptions/${first.id}/cancel`, undefined, { idempotencyKey: true });
      expect(cancelled.status).toBe(201);
      expect(cancelled.body.data.status).toBe('RELEASED');
      expect(cancelled.body.data).not.toHaveProperty('redemptionToken');
      expect((await customer.client.post(`/v1/reward-redemptions/${first.id}/cancel`, undefined, { idempotencyKey: true })).body.data.status).toBe('RELEASED');
      expect((await t.db.one(`SELECT status FROM reward_grants WHERE id = $1`, [grantId])).status).toBe('AVAILABLE');
      const late = await staff.client.post(
        `/v1/businesses/${w.businessId}/reward-redemptions/${first.id}/confirm`,
        { redemptionToken: first.redemptionToken },
        { idempotencyKey: true },
      );
      expect(late.status).toBe(410);
      expect(late.body.error.code).toBe('REDEMPTION_EXPIRED');

      // Reservation times out: confirm refused; the job releases it and the grant is available again.
      const second = await reserve(w, customer, grantId);
      await t.db.exec(`UPDATE reward_redemptions SET expires_at = now() - interval '1 minute' WHERE id = $1`, [second.id]);
      const expired = await staff.client.post(
        `/v1/businesses/${w.businessId}/reward-redemptions/${second.id}/confirm`,
        { redemptionToken: second.redemptionToken },
        { idempotencyKey: true },
      );
      expect(expired.status).toBe(410);
      await t.jobs.runNow(REWARDS_EXPIRY_JOB);
      expect((await t.db.one(`SELECT status FROM reward_redemptions WHERE id = $1`, [second.id])).status).toBe('EXPIRED');
      expect((await t.db.one(`SELECT status FROM reward_grants WHERE id = $1`, [grantId])).status).toBe('AVAILABLE');

      // A lapsed reservation does not block a new one (expired lazily on reserve).
      const third = await reserve(w, customer, grantId);
      await t.db.exec(`UPDATE reward_redemptions SET expires_at = now() - interval '1 minute' WHERE id = $1`, [third.id]);
      const fourth = await reserve(w, customer, grantId);
      expect((await t.db.one(`SELECT status FROM reward_redemptions WHERE id = $1`, [third.id])).status).toBe('EXPIRED');

      // The grant itself expires while reserved: the reservation lapse does not revive it.
      await t.db.exec(`UPDATE reward_grants SET expires_at = now() - interval '1 minute' WHERE id = $1`, [grantId]);
      await t.db.exec(`UPDATE reward_redemptions SET expires_at = now() - interval '1 minute' WHERE id = $1`, [fourth.id]);
      await t.jobs.runNow(REWARDS_EXPIRY_JOB);
      expect((await t.db.one(`SELECT status FROM reward_grants WHERE id = $1`, [grantId])).status).toBe('EXPIRED');
      const gone = await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true });
      expect(gone.status).toBe(410);
      expect(gone.body.error.code).toBe('REWARD_EXPIRED');
      expect((await customer.client.get('/v1/me/rewards')).body.data[0].status).toBe('EXPIRED');
    });

    it('an AVAILABLE grant past expiry is shown and treated as expired before the job runs', async () => {
      const { w, customer, grantId } = await grantWorld();
      await t.db.exec(`UPDATE reward_grants SET expires_at = now() - interval '1 minute' WHERE id = $1`, [grantId]);
      expect((await customer.client.get('/v1/me/rewards')).body.data[0].status).toBe('EXPIRED');
      const res = await customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId }, { idempotencyKey: true });
      expect(res.status).toBe(410);
      expect(res.body.error.code).toBe('REWARD_EXPIRED');
      await t.jobs.runNow(REWARDS_EXPIRY_JOB);
      expect(await t.db.one(`SELECT status, status_reason FROM reward_grants WHERE id = $1`, [grantId])).toEqual({
        status: 'EXPIRED',
        status_reason: 'Reward validity ended before use',
      });
    });

    it('paused definitions stop new grants but keep existing ones redeemable', async () => {
      const w = await createLoyaltyWorld(t);
      const { rewardDefinitionId } = await publishFundedMerchantChallenge(w, { targetCount: 1 });
      const early = await createCustomer(t);
      await purchase(t, w, early.id);
      expect(await grantsOf(t.db, early.id)).toHaveLength(1);
      await w.ownerClient.post(`/v1/businesses/${w.businessId}/rewards/${rewardDefinitionId}/pause`, undefined, { idempotencyKey: true });
      const late = await createCustomer(t);
      await purchase(t, w, late.id);
      expect(await grantsOf(t.db, late.id)).toHaveLength(0);
      const [grant] = await grantsOf(t.db, early.id);
      expect((await early.client.post(`/v1/rewards/${grant.id}/reserve`, { businessId: w.businessId }, { idempotencyKey: true })).status).toBe(201);
      const mine = await early.client.get('/v1/me/rewards');
      expect(mine.body.data[0].definition.status).toBe('PAUSED');
    });

    it('a second active reward on the same challenge is granted independently (one grant per definition)', async () => {
      const w = await createLoyaltyWorld(t);
      const { challengeId } = await publishFundedMerchantChallenge(w, { targetCount: 1 });
      await createActiveReward(w, { challengeId, kind: 'DISCOUNT', discountMinor: 500, title: 'AED 5 off (synthetic)' });
      const customer = await createCustomer(t);
      await purchase(t, w, customer.id);
      await purchase(t, w, customer.id);
      const grants = await grantsOf(t.db, customer.id);
      expect(grants).toHaveLength(2);
      expect(new Set(grants.map((g) => g.reward_definition_id)).size).toBe(2);
    });

    it('links a reservation only to a checkout of the redeeming business paid by the reward owner', async () => {
      const { w, customer, grantId } = await grantWorld();
      const reserveWith = (checkoutId: string) =>
        customer.client.post(`/v1/rewards/${grantId}/reserve`, { businessId: w.businessId, checkoutId }, { idempotencyKey: true });
      expect((await reserveWith(randomUUID())).status).toBe(422);
      const other = await createLoyaltyWorld(t, { regionId: w.regionId });
      const foreign = await purchase(t, other, customer.id, { drain: false });
      expect((await reserveWith(foreign.checkoutId)).status).toBe(422);
      const someoneElse = await createCustomer(t);
      const notMine = await purchase(t, w, someoneElse.id, { drain: false });
      expect((await reserveWith(notMine.checkoutId)).status).toBe(422);
      const mine = await purchase(t, w, customer.id, { drain: false });
      const linked = await reserveWith(mine.checkoutId);
      expect(linked.status).toBe(201);
      expect((await t.db.one(`SELECT checkout_id FROM reward_redemptions WHERE id = $1`, [linked.body.data.id])).checkout_id).toBe(mine.checkoutId);
    });
  });
});
