import { createTestApp, TestApp } from '../support/harness';
import { addMember, addRegionMember, createBranch, createMerchantWorld, createUser } from '../support/factories/identity';
import { AccessService } from '../../src/features/memberships/access.service';

describe('BE-004 scoped business, branch and region permissions', () => {
  let t: TestApp;
  let access: AccessService;
  beforeAll(async () => {
    t = await createTestApp();
    access = t.app.get(AccessService);
  });
  afterAll(() => t.close());

  const actorFor = (userId: string) => ({
    requestId: 'test',
    userSession: null,
    guestSession: null,
    user: { id: userId, displayName: 'x', locale: 'en' as const, status: 'ACTIVE' },
  });

  it('hides other businesses (404) and denies missing permissions (403)', async () => {
    const a = await createMerchantWorld(t.db);
    const b = await createMerchantWorld(t.db, { regionId: a.regionId });
    await expect(access.requireBusiness(actorFor(a.owner.id), b.businessId, 'business.read')).rejects.toMatchObject({ status: 404 });
    const staff = await createUser(t.db);
    await addMember(t.db, { businessId: a.businessId, userId: staff.id, role: 'STAFF', branchIds: [a.branchId] });
    await expect(access.requireBusiness(actorFor(staff.id), a.businessId, 'products.write')).rejects.toMatchObject({ status: 403 });
    await expect(access.requireBusiness(actorFor(staff.id), a.businessId, 'payments.confirm_manual')).rejects.toMatchObject({ status: 403 });
    const ok = await access.requireBusiness(actorFor(staff.id), a.businessId, 'checkout.create', { branchId: a.branchId });
    expect(ok.role).toBe('STAFF');
  });

  it('branch-limited staff cannot act on another branch', async () => {
    const w = await createMerchantWorld(t.db);
    const other = await createBranch(t.db, { businessId: w.businessId, regionId: w.regionId, name: 'Second stall' });
    const staff = await createUser(t.db);
    await addMember(t.db, { businessId: w.businessId, userId: staff.id, role: 'STAFF', branchIds: [w.branchId] });
    await expect(
      access.requireBusiness(actorFor(staff.id), w.businessId, 'checkout.create', { branchId: other.id }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('explicit grants extend only within the role grantable set', async () => {
    const w = await createMerchantWorld(t.db);
    const staff = await createUser(t.db);
    await addMember(t.db, {
      businessId: w.businessId,
      userId: staff.id,
      role: 'STAFF',
      permissions: ['payments.confirm_manual', 'memberships.manage'],
      allBranches: true,
    });
    const a = await access.requireBusiness(actorFor(staff.id), w.businessId, 'payments.confirm_manual');
    expect(a.permissions.has('memberships.manage')).toBe(false);
  });

  it('revocation takes effect on the next decision', async () => {
    const w = await createMerchantWorld(t.db);
    const mgr = await createUser(t.db);
    const m = await addMember(t.db, { businessId: w.businessId, userId: mgr.id, role: 'MANAGER', allBranches: true });
    await access.requireBusiness(actorFor(mgr.id), w.businessId, 'orders.read');
    await t.db.exec(`UPDATE business_memberships SET status='REVOKED' WHERE id=$1`, [m.id]);
    await expect(access.requireBusiness(actorFor(mgr.id), w.businessId, 'orders.read')).rejects.toMatchObject({ status: 404 });
  });

  it('regional admins are scoped to assigned regions', async () => {
    const w1 = await createMerchantWorld(t.db);
    const w2 = await createMerchantWorld(t.db);
    const admin = await createUser(t.db);
    await addRegionMember(t.db, { regionId: w1.regionId, userId: admin.id });
    await access.requireRegion(actorFor(admin.id), w1.regionId, 'region.businesses.verify');
    await expect(access.requireRegion(actorFor(admin.id), w2.regionId, 'region.businesses.verify')).rejects.toMatchObject({ status: 404 });
    await expect(access.requireRegion(actorFor(admin.id), w1.regionId, 'region.payments.refund')).rejects.toMatchObject({ status: 403 });
  });

  it('GET /me/memberships describes own grants only', async () => {
    const w = await createMerchantWorld(t.db);
    const c = await t.client().actAs(w.owner.id);
    const res = await c.get('/v1/me/memberships');
    expect(res.status).toBe(200);
    expect(res.body.data.businessMemberships).toHaveLength(1);
    expect(res.body.data.businessMemberships[0]).toMatchObject({ businessId: w.businessId, role: 'OWNER', allBranches: true });
    expect(res.body.data.platformPermissions).toEqual([]);
  });
});
