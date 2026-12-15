import { createProduct } from '../support/factories/catalog';
import { contractProblems } from '../support/contract';
import { addRegionMember, createBranch, createBusiness, createRegion, createUser } from '../support/factories/identity';
import { businessInput } from '../support/factories/merchant';
import { createMediaAsset } from '../support/factories/media';
import { createTestApp, TestApp } from '../support/harness';
import { TestClient } from '../support/client';

/** Regional business directory for region staff: listRegionBusinesses and getRegionBusiness. */
describe('Admin business list and detail', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function staff(regionId: string, role: 'COMMUNITY_ADMIN' | 'REVIEWER' | 'SUPPORT' | 'ANALYST', permissions: string[] = []): Promise<TestClient> {
    const u = await createUser(t.db, { displayName: `${role} (synthetic)` });
    await addRegionMember(t.db, { regionId, userId: u.id, role, permissions });
    return t.client().actAs(u.id);
  }

  /**
   * A business created and submitted through the real owner flow (so the audit trail is the real one), with one
   * validated document of its own as evidence (G6: at least one approved upload of the business is required).
   */
  async function submitted(regionId: string, nameEn: string) {
    const owner = await createUser(t.db, { displayName: 'Owner (synthetic)' });
    const c = await t.client().actAs(owner.id);
    const created = await c.post('/v1/businesses', businessInput(regionId, { name: { en: nameEn, ar: 'متجر تجريبي' } }), { idempotencyKey: true });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;
    const doc = await createMediaAsset(t.db, { businessId: id, regionId, uploadedBy: owner.id, kind: 'DOCUMENT' });
    const evidence = [doc.id];
    const submit = await c.post(`/v1/businesses/${id}/submit-verification`, { evidenceMediaIds: evidence, producerType: 'HOME_PRODUCER' }, { idempotencyKey: true });
    expect(submit.status).toBe(201);
    return { id, owner: c, evidence };
  }

  const decide = (admin: TestClient, regionId: string, businessId: string, decision: string, reason: string) =>
    admin.post(`/v1/admin/regions/${regionId}/businesses/${businessId}/verification`, { decision, reason }, { idempotencyKey: true });

  it('lists every status newest first with the latest submission, filters and pages', async () => {
    const region = await createRegion(t.db);
    const admin = await staff(region.id, 'COMMUNITY_ADMIN');
    const pending = await submitted(region.id, 'Pending Palms (synthetic)');
    const changes = await submitted(region.id, 'Changes Crafts (synthetic)');
    expect((await decide(admin, region.id, changes.id, 'NEEDS_INFORMATION', 'Add a stall photo')).status).toBe(201);
    const approved = await submitted(region.id, 'Approved Honey (synthetic)');
    expect((await decide(admin, region.id, approved.id, 'APPROVED', 'Licence checked')).status).toBe(201);
    const owner = await createUser(t.db);
    const draft = await createBusiness(t.db, { ownerId: owner.id, regionId: region.id, status: 'DRAFT', nameEn: 'Draft 100%_Dates (synthetic)' });
    const elsewhere = await createRegion(t.db);
    await createBusiness(t.db, { ownerId: owner.id, regionId: elsewhere.id, nameEn: 'Elsewhere (synthetic)' });

    const base = `/v1/admin/regions/${region.id}/businesses`;
    const all = await admin.get(base);
    expect(all.status).toBe(200);
    expect(all.headers['cache-control']).toContain('no-store');
    expect(all.body.data.map((b: any) => b.id)).toEqual([draft.id, approved.id, changes.id, pending.id]);
    for (const b of all.body.data) expect(contractProblems('AdminBusiness', b)).toEqual([]);
    const byId = new Map(all.body.data.map((b: any) => [b.id, b]));
    expect(byId.get(pending.id)).toMatchObject({ status: 'PENDING_REVIEW', latestVerification: { status: 'SUBMITTED', submittedAt: expect.any(String) } });
    expect(byId.get(changes.id)).toMatchObject({ status: 'DRAFT', latestVerification: { status: 'NEEDS_INFORMATION', reviewedAt: expect.any(String) } });
    expect(byId.get(approved.id)).toMatchObject({ status: 'VERIFIED', latestVerification: { status: 'APPROVED' } });
    expect((byId.get(draft.id) as any).latestVerification).toBeUndefined();
    expect(JSON.stringify(all.body)).not.toContain(owner.id);

    const ids = async (query: string) => {
      const res = await admin.get(`${base}?${query}`);
      expect(res.status).toBe(200);
      return res.body.data.map((b: any) => b.id);
    };
    expect(await ids('status=PENDING_REVIEW')).toEqual([pending.id]);
    expect(await ids('status=DRAFT')).toEqual([draft.id, changes.id]);
    expect(await ids('status=DRAFT&verificationStatus=NEEDS_INFORMATION')).toEqual([changes.id]);
    expect(await ids('q=honey')).toEqual([approved.id]);
    expect(await ids(`q=${encodeURIComponent('متجر')}`)).toEqual([approved.id, changes.id, pending.id]);
    expect(await ids(`q=${encodeURIComponent('100%_')}`)).toEqual([draft.id]);
    expect(await ids(`q=${encodeURIComponent('%')}`)).toEqual([draft.id]);
    expect(await ids('q=')).toHaveLength(4);

    const first = await admin.get(`${base}?limit=3`);
    expect(first.body.data).toHaveLength(3);
    expect(first.body.page.nextCursor).toEqual(expect.any(String));
    const second = await admin.get(`${base}?limit=3&cursor=${encodeURIComponent(first.body.page.nextCursor)}`);
    expect(second.body.data.map((b: any) => b.id)).toEqual([pending.id]);
    expect(second.body.page.nextCursor).toBeNull();

    for (const bad of ['status=OPEN', 'verificationStatus=PENDING', 'limit=0', 'limit=101', 'sort=name', `q=${'x'.repeat(201)}`]) {
      const res = await admin.get(`${base}?${bad}`);
      expect(res.status).toBe(400);
    }
  });

  it('opens the directory to either verify or suspend duty, and to members of the region only', async () => {
    const region = await createRegion(t.db);
    const b = await submitted(region.id, 'Gate Dates (synthetic)');
    const evidence = b.evidence;
    const list = `/v1/admin/regions/${region.id}/businesses`;
    const detail = `${list}/${b.id}`;
    expect((await t.client().get(list)).status).toBe(401);
    // Reviewers see the private evidence references; suspend-only duty sees the submissions without them.
    for (const [client, evidenceSeen] of [
      [await staff(region.id, 'REVIEWER'), evidence],
      [await staff(region.id, 'COMMUNITY_ADMIN'), evidence],
      [await staff(region.id, 'SUPPORT', ['region.businesses.suspend']), []],
    ] as const) {
      expect((await client.get(list)).status).toBe(200);
      const res = await client.get(detail);
      expect(res.status).toBe(200);
      expect(contractProblems('AdminBusinessDetail', res.body.data)).toEqual([]);
      expect(res.body.data.verifications).toEqual([expect.objectContaining({ status: 'SUBMITTED', evidenceMediaIds: evidenceSeen })]);
      if (evidenceSeen.length === 0) expect(JSON.stringify(res.body)).not.toContain(evidence[0]);
    }
    for (const client of [await staff(region.id, 'ANALYST'), await staff(region.id, 'SUPPORT')]) {
      const res = await client.get(list);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('PERMISSION_DENIED');
      expect((await client.get(detail)).status).toBe(403);
    }
    const elsewhere = await createRegion(t.db);
    const outsider = await staff(elsewhere.id, 'COMMUNITY_ADMIN');
    expect((await outsider.get(list)).status).toBe(404);
    expect((await outsider.get(detail)).status).toBe(404);
    // The business owner is not region staff.
    expect((await b.owner.get(detail)).status).toBe(404);
    // A business of another region is not visible through this region, even to its staff.
    const admin = await staff(region.id, 'COMMUNITY_ADMIN');
    const foreign = await submitted(elsewhere.id, 'Foreign (synthetic)');
    expect((await admin.get(`${list}/${foreign.id}`)).status).toBe(404);
    expect((await admin.get(`${list}/not-a-uuid`)).status).toBe(400);
  });

  it('explains a suspended business: reason, history, submissions, every branch and open work', async () => {
    const region = await createRegion(t.db);
    const admin = await staff(region.id, 'COMMUNITY_ADMIN');
    const b = await submitted(region.id, 'Detail Dates (synthetic)');
    expect((await decide(admin, region.id, b.id, 'REJECTED', 'Licence photo unreadable')).status).toBe(201);
    const resubmit = await b.owner.post(`/v1/businesses/${b.id}/submit-verification`, { evidenceMediaIds: b.evidence, producerType: 'HOME_PRODUCER' }, { idempotencyKey: true });
    expect(resubmit.status).toBe(201);
    expect((await decide(admin, region.id, b.id, 'APPROVED', 'Licence verified in person')).status).toBe(201);
    const base = `/v1/admin/regions/${region.id}/businesses/${b.id}`;
    expect((await admin.post(`${base}/suspend`, { reason: 'Food safety complaint under review' }, { idempotencyKey: true })).status).toBe(201);

    await createBranch(t.db, { businessId: b.id, regionId: region.id, name: 'Open stall' });
    await createBranch(t.db, { businessId: b.id, regionId: region.id, name: 'Hidden stall', status: 'HIDDEN' });
    await createProduct(t.db, { businessId: b.id, priceMinor: 2000 });
    const reporter = await createUser(t.db);
    await t.db.exec(
      `INSERT INTO moderation_reports(reported_by, region_id, resource_type, resource_id, reason, status, business_id)
       VALUES ($1,$2,'BUSINESS',$3,'Wrong opening hours (synthetic)','OPEN',$3),
              ($1,$2,'BUSINESS',$3,'Old report (synthetic)','DISMISSED',$3)`,
      [reporter.id, region.id, b.id],
    );
    await t.db.exec(
      `INSERT INTO support_cases(region_id, business_id, opened_by, kind, status, description, resolution)
       VALUES ($1,$2,$3,'ORDER_ISSUE','OPEN','Late pickup (synthetic)',NULL),
              ($1,$2,$3,'ORDER_ISSUE','RESOLVED','Done (synthetic)','Refunded at the stall')`,
      [region.id, b.id, reporter.id],
    );

    const res = await (await staff(region.id, 'REVIEWER')).get(base);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const d = res.body.data;
    expect(contractProblems('AdminBusinessDetail', d)).toEqual([]);
    expect(d.business).toMatchObject({ id: b.id, status: 'SUSPENDED', latestVerification: { status: 'APPROVED' } });
    expect(d.statusReason).toBe('Food safety complaint under review');
    expect(d.statusChangedAt).toBe(d.statusHistory[0].at);
    expect(d.statusHistory.map((h: any) => [h.event, h.fromStatus, h.toStatus, h.reason])).toEqual([
      ['SUSPENDED', 'VERIFIED', 'SUSPENDED', 'Food safety complaint under review'],
      ['APPROVED', 'PENDING_REVIEW', 'VERIFIED', 'Licence verified in person'],
      ['SUBMITTED', 'REJECTED', 'PENDING_REVIEW', undefined],
      ['REJECTED', 'PENDING_REVIEW', 'REJECTED', 'Licence photo unreadable'],
      ['SUBMITTED', 'DRAFT', 'PENDING_REVIEW', undefined],
      ['CREATED', undefined, 'DRAFT', undefined],
    ]);
    expect(d.verifications.map((v: any) => [v.status, v.reason])).toEqual([
      ['APPROVED', 'Licence verified in person'],
      ['REJECTED', 'Licence photo unreadable'],
    ]);
    expect(d.statusHistory[1].verificationId).toBe(d.verifications[0].id);
    expect(d.branches.map((br: any) => [br.name, br.status])).toEqual([
      ['Open stall', 'ACTIVE'],
      ['Hidden stall', 'HIDDEN'],
    ]);
    expect(d.counts).toEqual({ activeProducts: 1, openReports: 1, openSupportCases: 1 });
  });

  it('gives the rejection and change-request reasons as the status reason', async () => {
    const region = await createRegion(t.db);
    const admin = await staff(region.id, 'REVIEWER');
    const rejected = await submitted(region.id, 'Rejected (synthetic)');
    expect((await decide(admin, region.id, rejected.id, 'REJECTED', 'Not a local producer')).status).toBe(201);
    const changes = await submitted(region.id, 'Changes (synthetic)');
    expect((await decide(admin, region.id, changes.id, 'NEEDS_INFORMATION', 'Add a farm photo')).status).toBe(201);
    const pending = await submitted(region.id, 'Pending (synthetic)');
    const read = async (id: string) => (await admin.get(`/v1/admin/regions/${region.id}/businesses/${id}`)).body.data;
    expect((await read(rejected.id)).statusReason).toBe('Not a local producer');
    const c = await read(changes.id);
    expect(c.business.status).toBe('DRAFT');
    expect(c.statusReason).toBe('Add a farm photo');
    expect(c.statusHistory[0]).toMatchObject({ event: 'NEEDS_INFORMATION', fromStatus: 'PENDING_REVIEW', toStatus: 'DRAFT' });
    const p = await read(pending.id);
    expect(p.statusReason).toBeUndefined();
    expect(p.statusHistory[0]).toMatchObject({ event: 'SUBMITTED', toStatus: 'PENDING_REVIEW' });
    expect(p.counts).toEqual({ activeProducts: 0, openReports: 0, openSupportCases: 0 });
    expect(p.branches).toEqual([]);
  });
});
