import { AppConfig } from '../../src/core/config/app-config';
import { createTestApp, TestApp } from '../support/harness';
import { uniquePhone } from '../support/client';
import { createMerchantWorld, createUser } from '../support/factories/identity';

/** Local/demo-only OTP inbox read endpoint used by the frontend in development (not in the public contract). */
describe('dev OTP inbox', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('returns the latest code for a destination, accepting local UAE format, and matches the issued code', async () => {
    const c = t.client();
    const phone = uniquePhone(); // +9715XXXXXXXX
    const req = await c.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN' });
    expect(req.status).toBe(202);

    const local = `0${phone.slice(4)}`;
    const inbox = await c.get(`/v1/dev/otp-inbox/latest?destination=${encodeURIComponent(local)}`);
    expect(inbox.status).toBe(200);
    expect(inbox.body.data).toMatchObject({ destination: phone, purpose: 'LOGIN', code: expect.stringMatching(/^\d{6}$/) });
    expect(inbox.headers['cache-control']).toContain('no-store');
  });

  it('returns 404 for a destination with no pending code', async () => {
    const res = await t.client().get(`/v1/dev/otp-inbox/latest?destination=${encodeURIComponent(uniquePhone())}`);
    expect(res.status).toBe(404);
  });
});

/** Local/demo-only twin for team invitations (getDevInvitationInboxLatest): the link a new team member would receive. */
describe('dev invitation inbox', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  const latest = (destination: string) => t.client().get(`/v1/dev/invitation-inbox/latest?destination=${encodeURIComponent(destination)}`);

  it('returns the latest invitation with its business-app link and live status, which the invitee can accept', async () => {
    const w = await createMerchantWorld(t.db);
    const owner = await t.client().actAs(w.owner.id);
    const invitee = await createUser(t.db);
    const body = { identifier: invitee.phone, role: 'STAFF', permissions: [], branchIds: [], allBranches: true };
    const created = await owner.post(`/v1/businesses/${w.businessId}/invitations`, body, { idempotencyKey: true });
    expect(created.status).toBe(201);

    const res = await latest(`0${invitee.phone.slice(4)}`); // local UAE format
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const d = res.body.data;
    expect(Object.keys(d).sort()).toEqual(['acceptPath', 'businessId', 'businessName', 'destination', 'expiresAt', 'invitationId', 'status', 'token']);
    expect(d).toMatchObject({
      destination: invitee.phone,
      invitationId: created.body.data.id,
      businessId: w.businessId,
      businessName: 'Synthetic Dates Stall (demo)',
      status: 'PENDING',
      expiresAt: created.body.data.expiresAt,
    });
    expect(d.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(d.acceptPath).toBe(`/business/invite/${d.token}`);

    const accepted = await (await t.client().actAs(invitee.id)).post(`/v1/invitations/${d.token}/accept`, undefined, { idempotencyKey: true });
    expect(accepted.status).toBe(201);
    expect((await latest(invitee.phone)).body.data.status).toBe('ACCEPTED');

    // A revoked invitation still shows, with its status, until it expires.
    const second = await createUser(t.db);
    const inv2 = await owner.post(`/v1/businesses/${w.businessId}/invitations`, { ...body, identifier: second.phone }, { idempotencyKey: true });
    expect((await owner.delete(`/v1/businesses/${w.businessId}/invitations/${inv2.body.data.id}`)).status).toBe(200);
    expect((await latest(second.phone)).body.data.status).toBe('REVOKED');
  });

  it('answers 404 for an unknown or malformed destination and outside local/demo environments', async () => {
    expect((await latest(uniquePhone())).status).toBe(404);
    expect((await latest('not-a-phone')).status).toBe(404);
    expect((await latest('someone@example.org')).status).toBe(404);
    expect((await t.client().get('/v1/dev/invitation-inbox/latest')).status).toBe(400);

    const w = await createMerchantWorld(t.db);
    const invitee = await createUser(t.db);
    await (await t.client().actAs(w.owner.id)).post(
      `/v1/businesses/${w.businessId}/invitations`,
      { identifier: invitee.phone, role: 'STAFF', permissions: [], branchIds: [], allBranches: true },
      { idempotencyKey: true },
    );
    const config = t.app.get(AppConfig);
    const demo = jest.spyOn(config, 'demoEnabled', 'get').mockReturnValue(false);
    expect((await latest(invitee.phone)).status).toBe(404);
    demo.mockRestore();
    const prod = jest.spyOn(config, 'isProductionLike', 'get').mockReturnValue(true);
    expect((await latest(invitee.phone)).status).toBe(404);
    prod.mockRestore();
    expect((await latest(invitee.phone)).status).toBe(200);
  });
});
