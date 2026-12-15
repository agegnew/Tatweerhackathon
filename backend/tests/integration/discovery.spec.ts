import { OpeningHoursService } from '../../src/features/discovery/opening-hours.service';
import { createProduct } from '../support/factories/catalog';
import {
  addException,
  createMedia,
  createPassportChallenge,
  createPublishedOffer,
  createStall,
  dubaiDate,
  dubaiTime,
  LIWA,
  setHours,
} from '../support/factories/discovery';
import { BusinessStatus, createBusiness, createRegion, createUser } from '../support/factories/identity';
import { createTestApp, TestApp } from '../support/harness';

/** Always open: a 24h interval starting at local midnight every day (contiguous, no gap at midnight). */
const ALWAYS = [{ opensLocal: '00:00', closesLocal: '00:00', closesNextDay: true }];
const DAY = 86_400_000;

describe('BE-009 public map and discovery', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function world() {
    const region = await createRegion(t.db);
    const owner = await createUser(t.db, { displayName: 'Owner (synthetic)' });
    const biz = async (nameEn: string, opts: { status?: BusinessStatus; category?: string } = {}) =>
      createBusiness(t.db, { ownerId: owner.id, regionId: region.id, nameEn, ...opts });
    return { region, owner, biz };
  }

  describe('GET /businesses (listBusinesses)', () => {
    it('lists only verified businesses without requiring location, with a public projection only', async () => {
      const { region, owner, biz } = await world();
      const verified = await biz('Alpha Dates (synthetic)');
      await createStall(t.db, { businessId: verified.id, regionId: region.id, at: LIWA.stallA });
      for (const status of ['DRAFT', 'PENDING_REVIEW', 'REJECTED', 'SUSPENDED', 'ARCHIVED'] as const) {
        const hidden = await biz(`Hidden ${status} (synthetic)`, { status });
        await createStall(t.db, { businessId: hidden.id, regionId: region.id, at: LIWA.stallB });
      }
      await t.db.exec(`UPDATE businesses SET public_contact = $2 WHERE id = $1`, [
        verified.id,
        JSON.stringify({ phone: '+971500000001', email: 'shop@example.invalid', homeAddress: 'private villa 12', website: 'javascript:alert(1)' }),
      ]);
      await t.db.exec(`INSERT INTO business_verifications(business_id, submitted_by, evidence_refs, status) VALUES ($1,$2,'["private/trade-licence.pdf"]','APPROVED')`, [
        verified.id,
        owner.id,
      ]);

      const res = await t.client().get(`/v1/businesses?regionId=${region.id}`);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.body.page).toEqual({ nextCursor: null });
      expect(res.body.data).toHaveLength(1);
      const b = res.body.data[0];
      expect(b).toMatchObject({
        id: verified.id,
        regionId: region.id,
        slug: verified.slug,
        name: { en: 'Alpha Dates (synthetic)', ar: expect.any(String) },
        description: { en: 'Synthetic test merchant' },
        category: 'FOOD',
        status: 'VERIFIED',
        version: 1,
        publicContact: { phone: '+971500000001', email: 'shop@example.invalid' },
        ratingAverage: null,
        ratingCount: 0,
      });
      expect(Object.keys(b.publicContact).sort()).toEqual(['email', 'phone']);
      const json = JSON.stringify(res.body);
      for (const secret of [owner.id, 'private villa', 'trade-licence', 'ownerUserId', 'verification', 'membership']) expect(json).not.toContain(secret);
    });

    it('exposes only approved same-business media through approved derivative URLs', async () => {
      const { region, owner, biz } = await world();
      const a = await biz('Media Alpha (synthetic)');
      const other = await biz('Media Other (synthetic)');
      await createStall(t.db, { businessId: a.id, regionId: region.id, at: LIWA.stallA });
      await createStall(t.db, { businessId: other.id, regionId: region.id, at: LIWA.stallB });
      const logo = await createMedia(t.db, { businessId: a.id, regionId: region.id, uploadedBy: owner.id });
      const quarantined = await createMedia(t.db, { businessId: a.id, regionId: region.id, uploadedBy: owner.id, status: 'QUARANTINED' });
      const foreign = await createMedia(t.db, { businessId: a.id, regionId: region.id, uploadedBy: owner.id });
      await t.db.exec(`UPDATE businesses SET logo_media_id = $2, cover_media_id = $3 WHERE id = $1`, [a.id, logo.id, quarantined.id]);
      // Another business pointing at business A's asset must not publish it.
      await t.db.exec(`UPDATE businesses SET logo_media_id = $2 WHERE id = $1`, [other.id, foreign.id]);

      const res = await t.client().get(`/v1/businesses?regionId=${region.id}`);
      const byId = Object.fromEntries(res.body.data.map((b: any) => [b.id, b]));
      expect(byId[a.id].logo).toEqual({
        id: logo.id,
        kind: 'IMAGE',
        url: expect.stringMatching(new RegExp(`/v1/media/objects/approved/${logo.id}\\.webp$`)),
        altText: { en: 'Synthetic logo' },
      });
      expect(byId[a.id].logo.url).not.toContain('private/originals');
      expect(byId[a.id].cover).toBeUndefined();
      expect(byId[other.id].logo).toBeUndefined();
    });

    it('drops a business whose only location is an expired stall unless it keeps an active catalog', async () => {
      const { region, biz } = await world();
      const expiredOnly = await biz('Expired Only (synthetic)');
      await createStall(t.db, {
        businessId: expiredOnly.id,
        regionId: region.id,
        at: LIWA.stallA,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - 10 * DAY),
        validUntil: new Date(Date.now() - DAY),
      });
      const withCatalog = await biz('Expired With Catalog (synthetic)');
      await createStall(t.db, {
        businessId: withCatalog.id,
        regionId: region.id,
        at: LIWA.stallB,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - 10 * DAY),
        validUntil: new Date(Date.now() - DAY),
      });
      await createProduct(t.db, { businessId: withCatalog.id });
      const undatedTemporary = await biz('Undated Stall (synthetic)');
      await createStall(t.db, { businessId: undatedTemporary.id, regionId: region.id, at: LIWA.stallA, kind: 'TEMPORARY' });

      const res = await t.client().get(`/v1/businesses?regionId=${region.id}`);
      expect(res.body.data.map((b: any) => b.id)).toEqual([withCatalog.id]);
    });

    it('paginates with a stable cursor (default 20, max 100) and rejects bad paging input', async () => {
      const { region, biz } = await world();
      const ids: string[] = [];
      for (const n of ['Delta', 'Alpha', 'Echo', 'Charlie', 'Bravo']) {
        const b = await biz(`${n} Stall (synthetic)`);
        await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallA });
        ids.push(b.id);
      }
      const seen: string[] = [];
      const names: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const url: string = `/v1/businesses?regionId=${region.id}&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
        const res = await t.client().get(url);
        expect(res.status).toBe(200);
        expect(res.body.data.length).toBeLessThanOrEqual(2);
        for (const b of res.body.data) {
          seen.push(b.id);
          names.push(b.name.en);
        }
        cursor = res.body.page.nextCursor;
        pages++;
      } while (cursor && pages < 10);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(5);
      expect(seen.sort()).toEqual([...ids].sort());
      expect(names).toEqual([...names].sort());

      const c = t.client();
      const tampered = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
      for (const bad of [
        'limit=0',
        'limit=101',
        'limit=abc',
        'cursor=not-a-cursor',
        `cursor=${tampered({ k: 'Alpha', id: "x'; DROP TABLE businesses; --" })}`,
        `cursor=${tampered({ k: 7, id: ids[0] })}`,
        'regionId=nope',
        'lat=23.1',
        'q=' + 'x'.repeat(201),
      ]) {
        const res = await c.get(`/v1/businesses?${bad}`);
        expect({ bad, status: res.status }).toEqual({ bad, status: 400 });
        expect(['VALIDATION_ERROR', 'INVALID_CURSOR']).toContain(res.body.error.code);
      }
      const mapTampered = await c.get(`/v1/map/locations?regionId=${region.id}&cursor=${tampered({ k: 'A', id: 'not-a-uuid' })}`);
      expect(mapTampered.status).toBe(400);
      expect(mapTampered.body.error.code).toBe('INVALID_CURSOR');
    });

    it('filters by category (business or active product, case-insensitive, comma list), region and text', async () => {
      const { region, biz } = await world();
      const other = await world();
      const crafts = await biz('Palm Weavers (synthetic)', { category: 'HANDICRAFTS' });
      const coffee = await biz('Oasis Roastery (synthetic)', { category: 'FOOD' });
      await createProduct(t.db, { businessId: coffee.id, nameEn: 'Arabic coffee 250g (synthetic)', category: 'COFFEE' });
      const archivedProduct = await biz('Archived Honey (synthetic)', { category: 'FOOD' });
      await createProduct(t.db, { businessId: archivedProduct.id, nameEn: 'Sidr honey (synthetic)', category: 'HONEY', status: 'ARCHIVED' });
      const elsewhere = await other.biz('Palm Weavers West (synthetic)', { category: 'HANDICRAFTS' });
      for (const b of [crafts, coffee, archivedProduct]) await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallA });
      await createStall(t.db, { businessId: elsewhere.id, regionId: other.region.id, at: LIWA.stallB });

      const ids = async (qs: string) => (await t.client().get(`/v1/businesses?${qs}`)).body.data.map((b: any) => b.id);
      expect(await ids(`regionId=${region.id}&category=handicrafts`)).toEqual([crafts.id]);
      expect(await ids(`regionId=${region.id}&category=coffee`)).toEqual([coffee.id]);
      expect(await ids(`regionId=${region.id}&category=honey`)).toEqual([]);
      expect((await ids(`regionId=${region.id}&category=Coffee,%20HANDICRAFTS`)).sort()).toEqual([crafts.id, coffee.id].sort());
      expect(await ids(`regionId=${other.region.id}&category=handicrafts`)).toEqual([elsewhere.id]);
      expect(await ids(`regionId=${region.id}&q=weavers`)).toEqual([crafts.id]);
      expect(await ids(`regionId=${region.id}&q=arabic%20coffee`)).toEqual([coffee.id]);
      // LIKE wildcards are matched literally.
      expect(await ids(`regionId=${region.id}&q=%25`)).toEqual([]);
      expect(await ids(`regionId=${region.id}&q=_`)).toEqual([]);
    });

    it('removes a suspended business from the next result (no stale server cache)', async () => {
      const { region, biz } = await world();
      const b = await biz('Soon Suspended (synthetic)');
      await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallA, hours: ALWAYS });
      expect((await t.client().get(`/v1/businesses?regionId=${region.id}`)).body.data).toHaveLength(1);
      expect((await t.client().get(`/v1/map/locations?regionId=${region.id}`)).body.data).toHaveLength(1);
      await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [b.id]);
      expect((await t.client().get(`/v1/businesses?regionId=${region.id}`)).body.data).toHaveLength(0);
      expect((await t.client().get(`/v1/map/locations?regionId=${region.id}`)).body.data).toHaveLength(0);
    });
  });

  describe('GET /map/locations (listMapLocations)', () => {
    it('returns visible branches with hours, categories, offers and challenges; hides closed/hidden/expired/future/undated ones', async () => {
      const { region, biz } = await world();
      const b = await biz('Map Alpha (synthetic)', { category: 'FOOD' });
      await createProduct(t.db, { businessId: b.id, category: 'DATES' });
      const visible = await createStall(t.db, {
        businessId: b.id,
        regionId: region.id,
        at: LIWA.stallA,
        name: 'Festival stall',
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - DAY),
        validUntil: new Date(Date.now() + 10 * DAY),
        hours: [{ opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true }],
      });
      await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallB, status: 'HIDDEN' });
      await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallB, status: 'CLOSED' });
      await createStall(t.db, {
        businessId: b.id,
        regionId: region.id,
        at: LIWA.stallB,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - 5 * DAY),
        validUntil: new Date(Date.now() - 60_000),
      });
      await createStall(t.db, {
        businessId: b.id,
        regionId: region.id,
        at: LIWA.stallB,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() + DAY),
        validUntil: new Date(Date.now() + 5 * DAY),
      });
      await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallB, kind: 'TEMPORARY' });
      const offer = await createPublishedOffer(t.db, { businessId: b.id });
      await createPublishedOffer(t.db, { businessId: b.id, startsAt: new Date(Date.now() - 3 * DAY), endsAt: new Date(Date.now() - DAY) });
      await createPublishedOffer(t.db, { businessId: b.id, status: 'DRAFT' });
      const challenge = await createPassportChallenge(t.db, { regionId: region.id, businessIds: [b.id] });
      await createPassportChallenge(t.db, { regionId: region.id, businessIds: [b.id], status: 'DRAFT' });
      expect(offer.id).toEqual(expect.any(String));

      const res = await t.client().get(`/v1/map/locations?regionId=${region.id}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      const loc = res.body.data[0];
      expect(loc.branch).toMatchObject({
        id: visible.id,
        businessId: b.id,
        name: 'Festival stall',
        kind: 'TEMPORARY',
        publicAddress: expect.any(String),
        coordinates: { latitude: LIWA.stallA.latitude, longitude: LIWA.stallA.longitude },
        timezone: 'Asia/Dubai',
        validFrom: expect.any(String),
        validUntil: expect.any(String),
        status: 'ACTIVE',
        version: 1,
      });
      expect(loc.branch.hours).toHaveLength(7);
      expect(loc.branch.hours[0]).toEqual({ weekday: 0, opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true });
      expect(loc.business).toMatchObject({ id: b.id, status: 'VERIFIED' });
      expect(loc.categories).toEqual(['DATES', 'FOOD']);
      expect(loc.activeOfferCount).toBe(1);
      expect(loc.eligibleChallengeIds).toEqual([challenge.id]);
    });

    it('filters by bbox (PostGIS) and rejects invalid or oversized viewports', async () => {
      const { region, biz } = await world();
      const near = await biz('Near Festival (synthetic)');
      const far = await biz('Far Away (synthetic)');
      const inside = await createStall(t.db, { businessId: near.id, regionId: region.id, at: LIWA.stallA });
      await createStall(t.db, { businessId: far.id, regionId: region.id, at: LIWA.farAway });

      const box = '53.70,23.05,53.85,23.20';
      const res = await t.client().get(`/v1/map/locations?regionId=${region.id}&bbox=${box}`);
      expect(res.status).toBe(200);
      expect(res.body.data.map((l: any) => l.branch.id)).toEqual([inside.id]);
      expect((await t.client().get(`/v1/map/locations?regionId=${region.id}`)).body.data).toHaveLength(2);

      const c = t.client();
      for (const bad of ['53.7,23.0,53.8', '53.7,95,53.8,96', '181,23,182,24', '53.9,23.0,53.8,23.2', '50,20,56,24', 'a,b,c,d', '53.7,23.0,53.8,23.2,1']) {
        const r = await c.get(`/v1/map/locations?regionId=${region.id}&bbox=${encodeURIComponent(bad)}`);
        expect(r.status).toBe(400);
        expect(r.body.error.code).toBe('VALIDATION_ERROR');
      }
      const missingRegion = await c.get(`/v1/map/locations?bbox=${box}`);
      expect(missingRegion.status).toBe(400);
      expect((await c.get(`/v1/map/locations?regionId=${region.id}&openNow=false`)).status).toBe(400);
      expect((await c.get(`/v1/map/locations?regionId=${region.id}&near=23.1,53.7`)).status).toBe(400);
    });

    it('openNow returns only branches open now (timezone, exceptions) and paginates across filtered rows', async () => {
      const { region, biz } = await world();
      const openIds: string[] = [];
      for (const n of ['Open A', 'Open B', 'Open C']) {
        const b = await biz(`${n} (synthetic)`);
        openIds.push((await createStall(t.db, { businessId: b.id, regionId: region.id, at: LIWA.stallA, hours: ALWAYS })).id);
      }
      const closedToday = await biz('Closed Today (synthetic)');
      const closedBranch = await createStall(t.db, { businessId: closedToday.id, regionId: region.id, at: LIWA.stallA, hours: ALWAYS });
      for (const d of [dubaiDate(-1), dubaiDate(0), dubaiDate(1)]) await addException(t.db, closedBranch.id, d, { closed: true });
      const noHours = await biz('No Hours (synthetic)');
      const noHoursBranch = await createStall(t.db, { businessId: noHours.id, regionId: region.id, at: LIWA.stallB, hours: [] });

      const all = await t.client().get(`/v1/map/locations?regionId=${region.id}`);
      expect(all.body.data).toHaveLength(5);
      const flags = Object.fromEntries(all.body.data.map((l: any) => [l.branch.id, l.branch.isOpenNow]));
      for (const id of openIds) expect(flags[id]).toBe(true);
      // A4: always a boolean — false when closed today or without weekly hours.
      expect(flags[closedBranch.id]).toBe(false);
      expect(flags[noHoursBranch.id]).toBe(false);

      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const url: string = `/v1/map/locations?regionId=${region.id}&openNow=true&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
        const res = await t.client().get(url);
        expect(res.status).toBe(200);
        for (const l of res.body.data) {
          expect(l.branch.isOpenNow).toBe(true);
          seen.push(l.branch.id);
        }
        cursor = res.body.page.nextCursor;
        pages++;
      } while (cursor && pages < 10);
      expect(seen.sort()).toEqual([...openIds].sort());
    });
  });

  describe('OpeningHoursService (exported)', () => {
    it('evaluates stored overnight hours, exceptions and stall validity from the database', async () => {
      const { region, biz } = await world();
      const b = await biz('Hours Service (synthetic)');
      const day = dubaiDate(3);
      const branch = await createStall(t.db, {
        businessId: b.id,
        regionId: region.id,
        at: LIWA.stallA,
        kind: 'TEMPORARY',
        validFrom: new Date(Date.now() - DAY),
        validUntil: dubaiTime(dubaiDate(5), '00:00'),
        hours: [{ opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true }],
      });
      await addException(t.db, branch.id, dubaiDate(4), { closed: false, intervals: [{ opensLocal: '10:00', closesLocal: '12:00' }] });
      const svc = t.app.get(OpeningHoursService);

      expect(await svc.isOpenAt(branch.id, dubaiTime(day, '17:59'))).toBe(false);
      expect(await svc.isOpenAt(branch.id, dubaiTime(day, '23:30'))).toBe(true);
      expect(await svc.isOpenAt(branch.id, dubaiTime(dubaiDate(4), '01:30'))).toBe(true);
      expect(await svc.isOpenAt(branch.id, dubaiTime(dubaiDate(4), '11:00'))).toBe(true);
      expect(await svc.isOpenAt(branch.id, dubaiTime(dubaiDate(4), '19:00'))).toBe(false); // override replaces evening hours
      expect(await svc.isOpenAt(branch.id, dubaiTime(dubaiDate(5), '19:00'))).toBe(false); // stall expired
      expect(await svc.openWindows(branch.id, day)).toEqual([{ opensAt: dubaiTime(day, '18:00'), closesAt: dubaiTime(dubaiDate(4), '02:00') }]);
      expect(await svc.isOpenThroughout(branch.id, dubaiTime(day, '23:50'), dubaiTime(dubaiDate(4), '00:10'))).toBe(true);
      expect(await svc.isOpenAt('00000000-0000-4000-8000-000000000999', new Date())).toBe(false);

      await setHours(t.db, branch.id, []);
      expect(await svc.isOpenAt(branch.id, dubaiTime(day, '23:30'))).toBe(false);
    });
  });
});
