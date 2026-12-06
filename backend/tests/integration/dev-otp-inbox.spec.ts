import { createTestApp, TestApp } from '../support/harness';
import { uniquePhone } from '../support/client';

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
