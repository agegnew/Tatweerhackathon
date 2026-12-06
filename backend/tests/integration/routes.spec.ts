import { randomUUID } from 'node:crypto';
import { MapProviderUnavailableError, TravelEstimate } from '../../src/core/maps/map-provider';
import { TravelEstimator } from '../../src/core/maps/travel-estimator';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { createProduct } from '../support/factories/catalog';
import { addException, createPassportChallenge, createStall, dubaiDate, dubaiTime, LIWA } from '../support/factories/discovery';
import { createBusiness, createRegion, createUser } from '../support/factories/identity';
import { createTestApp, TestApp } from '../support/harness';
import { TestClient } from '../support/client';

const DAY = 86_400_000;
const TOMORROW = dubaiDate(1);
const STARTS_AT = dubaiTime(TOMORROW, '10:00');
const STOP_KEYS = ['arrivalAt', 'branchId', 'businessId', 'challengeIds', 'departureAt', 'estimatedSpendMinor', 'reason', 'travelSeconds', 'visitMinutes'];
const PREVIEW_KEYS = ['estimatedSpendMinor', 'estimatedTravelSeconds', 'expiresAt', 'id', 'stops', 'travelEstimateStatus', 'warnings'];

describe('BE-023 Smart Explorer Route', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());
  beforeEach(() => t.app.get(RateLimiter).reset());

  /** Curated synthetic Liwa world: dates stall, crafts workshop and a coffee roastery a few km apart. */
  async function liwaWorld() {
    const region = await createRegion(t.db);
    const owner = await createUser(t.db, { displayName: 'Owner (synthetic)' });
    const make = async (nameEn: string, category: string, at: { latitude: number; longitude: number }, product: { category: string; priceMinor: number; nameEn: string }) => {
      const business = await createBusiness(t.db, { ownerId: owner.id, regionId: region.id, nameEn, category });
      const branch = await createStall(t.db, { businessId: business.id, regionId: region.id, at });
      await createProduct(t.db, { businessId: business.id, category: product.category, priceMinor: product.priceMinor, nameEn: product.nameEn });
      return { businessId: business.id, branchId: branch.id };
    };
    const dates = await make('Palm Pantry (synthetic)', 'FOOD', LIWA.stallA, { category: 'DATES', priceMinor: 2000, nameEn: 'Khalas dates 1kg' });
    const crafts = await make('Dune Crafts (synthetic)', 'HANDICRAFTS', LIWA.stallB, { category: 'WEAVING', priceMinor: 9000, nameEn: 'Palm basket' });
    const coffee = await make('Oasis Roastery (synthetic)', 'FOOD', LIWA.mezairaa, { category: 'COFFEE', priceMinor: 2500, nameEn: 'Arabic coffee 250g' });
    return { region, owner, dates, crafts, coffee };
  }

  function request(regionId: string, over: Record<string, unknown> = {}) {
    return {
      regionId,
      start: LIWA.festival,
      startsAt: STARTS_AT.toISOString(),
      availableMinutes: 180,
      interests: [],
      travelMode: 'DRIVING',
      ...over,
    };
  }

  async function preview(c: TestClient, body: Record<string, unknown>) {
    const res = await c.post('/v1/routes/preview', body);
    if (res.status !== 200) throw new Error(`preview failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  }

  describe('POST /routes/preview (previewRoute)', () => {
    it('builds a feasible, labeled itinerary for a guest and stores no start coordinates', async () => {
      const w = await liwaWorld();
      const c = t.client();
      const start = { latitude: 23.10987, longitude: 53.77991 };
      const res = await c.post('/v1/routes/preview', request(w.region.id, { start }));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const p = res.body.data;
      expect(Object.keys(p).sort()).toEqual(PREVIEW_KEYS);
      expect(p.travelEstimateStatus).toBe('AVAILABLE');
      expect(p.stops).toHaveLength(3);
      expect(p.warnings[0]).toMatch(/^TRAVEL_ESTIMATE_STRAIGHT_LINE: .*40 km\/h.*not live navigation/);
      expect(p.warnings.some((x: string) => x.startsWith('SPEND_ESTIMATE:'))).toBe(true);
      expect(p.warnings.some((x: string) => x.startsWith('OPENING_HOURS_CHECKED:'))).toBe(true);
      const expires = Date.parse(p.expiresAt) - Date.now();
      expect(expires).toBeGreaterThan(25 * 60_000);
      expect(expires).toBeLessThanOrEqual(30 * 60_000);

      let clock = STARTS_AT.getTime();
      let travel = 0;
      let spend = 0;
      for (const s of p.stops) {
        expect(Object.keys(s).every((k) => STOP_KEYS.includes(k))).toBe(true);
        expect(s.travelSeconds % 60).toBe(0);
        expect(Date.parse(s.arrivalAt)).toBeGreaterThanOrEqual(clock + s.travelSeconds * 1000);
        expect(Date.parse(s.departureAt) - Date.parse(s.arrivalAt)).toBe(s.visitMinutes * 60_000);
        expect(s.visitMinutes).toBe(20);
        expect(Date.parse(s.departureAt)).toBeLessThanOrEqual(STARTS_AT.getTime() + 180 * 60_000);
        expect(s.reason.length).toBeGreaterThan(10);
        expect(s.reason.length).toBeLessThanOrEqual(500);
        clock = Date.parse(s.departureAt);
        travel += s.travelSeconds;
        spend += s.estimatedSpendMinor;
      }
      expect(p.estimatedTravelSeconds).toBe(travel);
      expect(p.estimatedSpendMinor).toBe(spend);
      expect(spend).toBe(2000 + 9000 + 2500);
      expect(new Set(p.stops.map((s: any) => s.branchId))).toEqual(new Set([w.dates.branchId, w.crafts.branchId, w.coffee.branchId]));

      // Deterministic: the same request gives the same sequence.
      const again = await preview(c, request(w.region.id, { start }));
      expect(again.stops.map((s: any) => s.branchId)).toEqual(p.stops.map((s: any) => s.branchId));

      const row = await t.db.one(`SELECT * FROM route_previews WHERE id = $1`, [p.id]);
      expect(row.actor_scope).toMatch(/^guest:/);
      const stored = JSON.stringify(row);
      expect(stored).not.toContain('23.10987');
      expect(stored).not.toContain('53.77991');
      expect(stored).not.toContain('latitude');
    });

    it('requires a CSRF token bound to a session (guest or user)', async () => {
      const w = await liwaWorld();
      const res = await t.client().post('/v1/routes/preview', request(w.region.id), { noCsrf: true });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CSRF_INVALID');
    });

    it('proposes only active stops open for the whole visit (closing times, expired stalls, suspension, distance)', async () => {
      const region = await createRegion(t.db);
      const owner = await createUser(t.db);
      const biz = (nameEn: string, status: 'VERIFIED' | 'SUSPENDED' = 'VERIFIED') => createBusiness(t.db, { ownerId: owner.id, regionId: region.id, nameEn, status });
      const open = await createStall(t.db, { businessId: (await biz('Open Stall (synthetic)')).id, regionId: region.id, at: LIWA.stallA });
      await createStall(t.db, {
        businessId: (await biz('Closes Soon (synthetic)')).id,
        regionId: region.id,
        at: LIWA.stallB,
        hours: [{ opensLocal: '08:00', closesLocal: '10:15' }],
      });
      await createStall(t.db, {
        businessId: (await biz('Expired Stall (synthetic)')).id,
        regionId: region.id,
        at: LIWA.stallB,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - 5 * DAY),
        validUntil: new Date(STARTS_AT.getTime() - 3_600_000),
      });
      await createStall(t.db, {
        businessId: (await biz('Expires Mid Route (synthetic)')).id,
        regionId: region.id,
        at: LIWA.stallB,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - DAY),
        validUntil: new Date(STARTS_AT.getTime() + 10 * 60_000),
      });
      await createStall(t.db, { businessId: (await biz('Suspended (synthetic)', 'SUSPENDED')).id, regionId: region.id, at: LIWA.stallA });
      await createStall(t.db, { businessId: (await biz('Hidden Branch (synthetic)')).id, regionId: region.id, at: LIWA.stallA, status: 'HIDDEN' });
      await createStall(t.db, { businessId: (await biz('Far Away (synthetic)')).id, regionId: region.id, at: LIWA.farAway });
      const closedDay = await createStall(t.db, { businessId: (await biz('Holiday Closure (synthetic)')).id, regionId: region.id, at: LIWA.stallB });
      await addException(t.db, closedDay.id, TOMORROW, { closed: true });

      const p = await preview(t.client(), request(region.id, { availableMinutes: 60 }));
      expect(p.stops.map((s: any) => s.branchId)).toEqual([open.id]);
    });

    it('returns an explained empty result instead of a fabricated route when nothing is eligible', async () => {
      const w = await liwaWorld();
      const c = t.client();
      const none = await preview(c, request(w.region.id, { interests: ['camel racing'] }));
      expect(none.stops).toEqual([]);
      expect(none.estimatedSpendMinor).toBe(0);
      expect(none.travelEstimateStatus).toBe('AVAILABLE');
      const why = none.warnings.find((x: string) => x.startsWith('NO_ELIGIBLE_STOPS:'));
      expect(why).toContain('3 not matching interests');

      const lateNight = await preview(c, request(w.region.id, { startsAt: dubaiTime(TOMORROW, '22:00').toISOString(), availableMinutes: 60 }));
      expect(lateNight.stops).toEqual([]);
      expect(lateNight.warnings.find((x: string) => x.startsWith('NO_ELIGIBLE_STOPS:'))).toContain('3 closed during the window');

      const elsewhere = await preview(c, request(w.region.id, { start: { latitude: 51.5, longitude: -0.12 } }));
      expect(elsewhere.stops).toEqual([]);
    });

    it('uses interests, distinguishes zero budget from unspecified budget and respects a positive budget', async () => {
      const w = await liwaWorld();
      const c = t.client();
      const dates = await preview(c, request(w.region.id, { interests: ['Dates'] }));
      expect(dates.stops.map((s: any) => s.branchId)).toEqual([w.dates.branchId]);
      expect(dates.stops[0].reason).toContain('Matches your interests: dates');
      expect(dates.stops[0].estimatedSpendMinor).toBe(2000);

      const zero = await preview(c, request(w.region.id, { budgetMinor: 0 }));
      expect(zero.stops).toHaveLength(3);
      expect(zero.stops.every((s: any) => s.estimatedSpendMinor === 0 && s.reason.includes('No purchase planned'))).toBe(true);
      expect(zero.estimatedSpendMinor).toBe(0);
      expect(zero.warnings.some((x: string) => x.startsWith('ZERO_BUDGET:'))).toBe(true);

      const capped = await preview(c, request(w.region.id, { budgetMinor: 5000 }));
      expect(capped.estimatedSpendMinor).toBeLessThanOrEqual(5000);
      expect(capped.stops.map((s: any) => s.branchId)).not.toContain(w.crafts.branchId);
      expect(capped.warnings.some((x: string) => x.startsWith('BUDGET_EXCLUDED: 1 stop'))).toBe(true);
      expect(capped.warnings.find((x: string) => x.startsWith('SPEND_ESTIMATE:'))).toContain('AED 50.00 budget is a preference');

      const one = await preview(c, request(w.region.id, { maxStops: 1 }));
      expect(one.stops).toHaveLength(1);
    });

    it('can prioritize a passport challenge stop without imposing a purchase', async () => {
      const w = await liwaWorld();
      const challenge = await createPassportChallenge(t.db, { regionId: w.region.id, businessIds: [w.coffee.businessId] });
      const unknown = randomUUID();
      const p = await preview(t.client(), request(w.region.id, { challengeIds: [challenge.id, unknown], budgetMinor: 0 }));
      expect(p.stops[0].branchId).toBe(w.coffee.branchId);
      expect(p.stops[0].challengeIds).toEqual([challenge.id]);
      expect(p.stops[0].reason).toContain('no purchase required');
      expect(p.stops[0].estimatedSpendMinor).toBe(0);
      expect(p.warnings.find((x: string) => x.startsWith('CHALLENGE_NOT_IN_ROUTE:'))).toContain(unknown);
    });

    it('validates coordinates, bounds and request size', async () => {
      const w = await liwaWorld();
      const c = t.client();
      const bad: Array<Record<string, unknown>> = [
        { start: { latitude: 91, longitude: 53.78 } },
        { start: { latitude: 23.1, longitude: -181 } },
        { start: { latitude: '23.1', longitude: 53.78 } },
        { start: undefined },
        { interests: Array.from({ length: 11 }, (_, i) => `i${i}`) },
        { interests: ['x'.repeat(101)] },
        { maxStops: 9 },
        { maxStops: 0 },
        { availableMinutes: 10 },
        { availableMinutes: 1441 },
        { travelMode: 'FLYING' },
        { budgetMinor: -1 },
        { budgetMinor: 1.5 },
        { challengeIds: ['nope'] },
        { startsAt: 'tomorrow morning' },
        { startsAt: new Date(Date.now() - 2 * 3_600_000).toISOString() },
        { startsAt: new Date(Date.now() + 60 * DAY).toISOString() },
        { locationHistory: [LIWA.festival] },
      ];
      for (const over of bad) {
        const res = await c.post('/v1/routes/preview', request(w.region.id, over));
        expect({ over, status: res.status, code: res.body.error?.code }).toEqual({ over, status: 400, code: 'VALIDATION_ERROR' });
      }
      const unknownRegion = await c.post('/v1/routes/preview', request(randomUUID()));
      expect(unknownRegion.status).toBe(404);
    });

    it('rate-limits previews per session', async () => {
      const region = await createRegion(t.db);
      const owner = await createUser(t.db);
      const b = await createBusiness(t.db, { ownerId: owner.id, regionId: region.id });
      await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallA });
      const c = t.client();
      for (let i = 0; i < 20; i++) expect((await c.post('/v1/routes/preview', request(region.id))).status).toBe(200);
      const limited = await c.post('/v1/routes/preview', request(region.id));
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // Another session is unaffected.
      expect((await t.client().post('/v1/routes/preview', request(region.id))).status).toBe(200);
    });

    describe('map provider behavior', () => {
      let estimator: any;
      let original: unknown;
      let originalDeadline: number;
      beforeEach(() => {
        estimator = t.app.get(TravelEstimator);
        original = estimator.provider;
        originalDeadline = estimator.deadlineMs;
      });
      afterEach(() => {
        estimator.provider = original;
        estimator.deadlineMs = originalDeadline;
      });

      it('falls back with ROUTE_ESTIMATE_UNAVAILABLE semantics when the provider fails', async () => {
        const w = await liwaWorld();
        estimator.provider = {
          name: 'mapbox',
          estimateLegs: async () => {
            throw new MapProviderUnavailableError('INVALID_CREDENTIALS');
          },
        };
        const p = await preview(t.client(), request(w.region.id));
        expect(p.travelEstimateStatus).toBe('UNAVAILABLE');
        expect(p.estimatedTravelSeconds).toBeUndefined();
        expect(p.stops.length).toBeGreaterThan(0);
        for (const s of p.stops) expect(s.travelSeconds).toBeUndefined();
        expect(p.warnings[0]).toMatch(/^ROUTE_ESTIMATE_UNAVAILABLE: .*INVALID_CREDENTIALS.*no travel times are shown/);
      });

      it('falls back quickly when the provider hangs (timeout)', async () => {
        const w = await liwaWorld();
        estimator.provider = { name: 'mapbox', estimateLegs: () => new Promise<TravelEstimate>(() => undefined) };
        estimator.deadlineMs = 200;
        const started = Date.now();
        const p = await preview(t.client(), request(w.region.id));
        expect(Date.now() - started).toBeLessThan(5000);
        expect(p.travelEstimateStatus).toBe('UNAVAILABLE');
        expect(p.warnings[0]).toContain('TIMEOUT');
      });

      it('re-times with provider legs and removes stops that would arrive after closing', async () => {
        const w = await liwaWorld();
        estimator.provider = {
          name: 'mapbox',
          estimateLegs: async (points: unknown[]) => ({
            provider: 'mapbox',
            basis: 'PROVIDER_ESTIMATE',
            legs: points.slice(1).map((_, i) => ({ distanceMeters: 1000, durationSeconds: i === 0 ? 120 : 4 * 3600 })),
          }),
        };
        const p = await preview(t.client(), request(w.region.id));
        expect(p.travelEstimateStatus).toBe('AVAILABLE');
        expect(p.stops).toHaveLength(1);
        expect(p.stops[0].travelSeconds).toBe(120);
        expect(p.estimatedTravelSeconds).toBe(120);
        expect(p.warnings[0]).toMatch(/^TRAVEL_ESTIMATE_PROVIDER: Travel times are mapbox driving estimates/);
        expect(p.warnings.some((x: string) => x.startsWith('STOPS_REMOVED_AFTER_TRAVEL_ESTIMATE: 2 stop'))).toBe(true);
      });
    });
  });

  describe('POST/GET /me/routes (saveRoute, listSavedRoutes)', () => {
    it('saves the caller’s own preview once (idempotent) and refuses guests, other users and missing keys', async () => {
      const w = await liwaWorld();
      const user = await createUser(t.db);
      const c = await t.client().actAs(user.id);
      const p = await preview(c, request(w.region.id));

      const guest = t.client();
      const guestSave = await guest.post('/v1/me/routes', { previewId: p.id }, { idempotencyKey: true });
      expect(guestSave.status).toBe(401);
      expect((await c.post('/v1/me/routes', { previewId: p.id })).body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

      const key = `save-${randomUUID()}`;
      const saved = await c.post('/v1/me/routes', { previewId: p.id }, { idempotencyKey: key });
      expect(saved.status).toBe(201);
      const plan = saved.body.data;
      expect(Object.keys(plan).sort()).toEqual(PREVIEW_KEYS);
      expect(plan.id).not.toBe(p.id);
      expect(plan.stops).toEqual(p.stops);
      expect(plan.travelEstimateStatus).toBe(p.travelEstimateStatus);
      expect(plan.warnings).toEqual(p.warnings);
      const lastDeparture = Math.max(...p.stops.map((s: any) => Date.parse(s.departureAt)));
      expect(Date.parse(plan.expiresAt)).toBe(lastDeparture + 30 * DAY);

      const replay = await c.post('/v1/me/routes', { previewId: p.id }, { idempotencyKey: key });
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body.data.id).toBe(plan.id);
      const otherKey = await c.post('/v1/me/routes', { previewId: p.id }, { idempotencyKey: true });
      expect(otherKey.status).toBe(201);
      expect(otherKey.body.data.id).toBe(plan.id);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM route_plans WHERE user_id = $1`, [user.id])).n).toBe(1);

      const stranger = await t.client().actAs((await createUser(t.db)).id);
      const steal = await stranger.post('/v1/me/routes', { previewId: p.id }, { idempotencyKey: true });
      expect(steal.status).toBe(404);
      expect((await stranger.post('/v1/me/routes', { previewId: 'nope' }, { idempotencyKey: true })).status).toBe(400);
    });

    it('lets a guest who signs in save the preview made in the same browser session', async () => {
      const w = await liwaWorld();
      const c = t.client();
      const p = await preview(c, request(w.region.id));
      await c.actAs((await createUser(t.db)).id);
      const saved = await c.post('/v1/me/routes', { previewId: p.id }, { idempotencyKey: true });
      expect(saved.status).toBe(201);
    });

    it('rejects expired previews, empty previews and stops that are no longer available', async () => {
      const w = await liwaWorld();
      const c = await t.client().actAs((await createUser(t.db)).id);

      const expired = await preview(c, request(w.region.id));
      await t.db.exec(`UPDATE route_previews SET expires_at = now() - interval '1 minute' WHERE id = $1`, [expired.id]);
      const gone = await c.post('/v1/me/routes', { previewId: expired.id }, { idempotencyKey: true });
      expect(gone.status).toBe(410);
      expect(gone.body.error.code).toBe('ROUTE_PREVIEW_EXPIRED');

      const empty = await preview(c, request(w.region.id, { interests: ['camel racing'] }));
      const emptySave = await c.post('/v1/me/routes', { previewId: empty.id }, { idempotencyKey: true });
      expect(emptySave.status).toBe(422);
      expect(emptySave.body.error.code).toBe('ROUTE_EMPTY');

      const stale = await preview(c, request(w.region.id, { interests: ['weaving'] }));
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [w.crafts.businessId]);
      const changed = await c.post('/v1/me/routes', { previewId: stale.id }, { idempotencyKey: true });
      expect(changed.status).toBe(409);
      expect(changed.body.error.code).toBe('ROUTE_STOPS_CHANGED');
      expect(changed.body.error.details).toEqual([{ field: 'stops', code: 'STOP_UNAVAILABLE', branchId: w.crafts.branchId }]);
    });

    it('lists only the caller’s unexpired plans, newest first, with updated availability warnings', async () => {
      const w = await liwaWorld();
      const user = await createUser(t.db);
      const c = await t.client().actAs(user.id);
      const planIds: string[] = [];
      for (const interests of [['dates'], ['weaving'], ['coffee']]) {
        const p = await preview(c, request(w.region.id, { interests }));
        const saved = await c.post('/v1/me/routes', { previewId: p.id }, { idempotencyKey: true });
        expect(saved.status).toBe(201);
        planIds.push(saved.body.data.id);
        await new Promise((r) => setTimeout(r, 5));
      }
      const other = await t.client().actAs((await createUser(t.db)).id);
      const otherPreview = await preview(other, request(w.region.id));
      expect((await other.post('/v1/me/routes', { previewId: otherPreview.id }, { idempotencyKey: true })).status).toBe(201);

      const first = await c.get('/v1/me/routes?limit=2');
      expect(first.status).toBe(200);
      expect(first.headers['cache-control']).toBe('no-store');
      expect(first.body.data.map((r: any) => r.id)).toEqual([planIds[2], planIds[1]]);
      const second = await c.get(`/v1/me/routes?limit=2&cursor=${first.body.page.nextCursor}`);
      expect(second.body.data.map((r: any) => r.id)).toEqual([planIds[0]]);
      expect(second.body.page.nextCursor).toBeNull();

      // A stop's branch closes after saving: the plan stays, flagged for the visitor.
      await t.db.exec(`UPDATE branches SET status = 'CLOSED' WHERE id = $1`, [w.crafts.branchId]);
      await t.db.exec(`UPDATE route_plans SET expires_at = now() - interval '1 second' WHERE id = $1`, [planIds[2]]);
      const after = await c.get('/v1/me/routes');
      expect(after.body.data.map((r: any) => r.id)).toEqual([planIds[1], planIds[0]]);
      const crafts = after.body.data[0];
      expect(crafts.warnings[crafts.warnings.length - 1]).toBe(
        `STOP_UNAVAILABLE: The stop at branch ${w.crafts.branchId} is no longer open or published for its planned time; regenerate the route.`,
      );
      expect(after.body.data[1].warnings.some((x: string) => x.startsWith('STOP_UNAVAILABLE'))).toBe(false);

      expect((await t.client().get('/v1/me/routes')).status).toBe(401);
      expect((await c.get('/v1/me/routes?cursor=garbage')).status).toBe(400);
    });

    it('pages saved plans exactly even when they were created within the same millisecond', async () => {
      const region = await createRegion(t.db);
      const user = await createUser(t.db);
      const ids: string[] = [];
      for (const us of ['123001', '123002', '123003']) {
        const row = await t.db.one(
          `INSERT INTO route_plans(user_id, region_id, preferences, stops, estimated_spend_minor, expires_at, created_at)
           VALUES ($1,$2,'{}','[]',0, now() + interval '1 day', $3::timestamptz) RETURNING id`,
          [user.id, region.id, `2026-12-06T10:00:00.${us}Z`],
        );
        ids.push(row.id);
      }
      const c = await t.client().actAs(user.id);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res = await c.get(`/v1/me/routes?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
        expect(res.status).toBe(200);
        seen.push(...res.body.data.map((r: any) => r.id));
        cursor = res.body.page.nextCursor;
      } while (cursor && seen.length < 10);
      expect(seen).toEqual([...ids].reverse());
      const tampered = Buffer.from(JSON.stringify({ k: '2026-12-06', id: ids[0] })).toString('base64url');
      expect((await c.get(`/v1/me/routes?cursor=${tampered}`)).body.error.code).toBe('INVALID_CURSOR');
    });

    it('purges expired previews and plans with the retention job', async () => {
      const w = await liwaWorld();
      const user = await createUser(t.db);
      const c = await t.client().actAs(user.id);
      const keep = await preview(c, request(w.region.id));
      const drop = await preview(c, request(w.region.id));
      await t.db.exec(`UPDATE route_previews SET expires_at = now() - interval '1 minute' WHERE id = $1`, [drop.id]);
      expect(await t.jobs.runNow('routes.purge-expired')).toBe(true);
      const ids = (await t.db.query(`SELECT id FROM route_previews WHERE id = ANY($1::uuid[])`, [[keep.id, drop.id]])).map((r) => r.id);
      expect(ids).toEqual([keep.id]);
    });
  });
});
