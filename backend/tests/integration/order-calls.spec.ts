import request from 'supertest';
import { AppConfig } from '../../src/core/config/app-config';
import { twilioSignature } from '../../src/core/integrations/phone/twilio';
import { FishAudio } from '../../src/core/integrations/voice/fish-audio';
import type { DomainEvent } from '../../src/core/messaging/outbox.types';
import { OrderCallsService } from '../../src/features/order-calls/order-calls.service';
import { createOrder, createSaleWorld, setOrderStatus, type SaleWorld } from '../support/factories/orders-fixtures';
import { createTestApp, TestApp } from '../support/harness';
import type { TestClient } from '../support/client';

const BASE = 'https://liwa.test';
const TOKEN = 'twilio-auth-token';

/** "New order" calls: one per order, Fish Audio clips only, signed webhooks, key 1 → PREPARING. */
describe('order calls', () => {
  let t: TestApp;
  let w: SaleWorld;
  let owner: TestClient;
  let calls: OrderCallsService;
  let fish: FishAudio;
  let dialed: { to: string; url: string }[];
  let fishOk = true;

  beforeAll(async () => {
    t = await createTestApp();
    const env = t.app.get(AppConfig).env as unknown as Record<string, unknown>;
    Object.assign(env, { TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: TOKEN, TWILIO_FROM_NUMBER: '+15550001111', PUBLIC_API_BASE_URL: BASE });
    calls = t.app.get(OrderCallsService);
    fish = t.app.get(FishAudio);
    jest.spyOn(fish, 'available', 'get').mockReturnValue(true);
    fish.fetchImpl = (async () =>
      fishOk ? new Response(new Uint8Array([0xff, 0xfb, 1, 2, 3]), { status: 200 }) : new Response('down', { status: 503 })) as unknown as typeof fetch;
    calls.fetchImpl = (async (_url: string, init: RequestInit) => {
      const p = new URLSearchParams(String(init.body));
      dialed.push({ to: p.get('To')!, url: p.get('Url')! });
      return new Response(JSON.stringify({ sid: `CA${dialed.length}` }), { status: 201 });
    }) as unknown as typeof fetch;
    w = await createSaleWorld(t);
    owner = await t.client().actAs(w.owner.id);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(() => {
    dialed = [];
    fishOk = true;
  });

  const confirmed = (orderId: string, channel = 'ONLINE') =>
    ({ id: `evt-${orderId}`, type: 'order.confirmed', payload: { orderId, businessId: w.businessId, channel } }) as unknown as DomainEvent;
  const deliver = (e: DomainEvent) => t.db.transaction(() => calls.onOrderConfirmed(e));
  const waitFor = async (orderId: string, status: string) => {
    for (let i = 0; i < 100; i++) {
      const row = await t.db.maybeOne<{ status: string }>(`SELECT status FROM order_calls WHERE order_id = $1`, [orderId]);
      if (row?.status === status) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`call for ${orderId} never reached ${status}`);
  };
  const twilio = (path: string, params: Record<string, string>, signature?: string) =>
    request(t.app.getHttpServer())
      .post(path)
      .type('form')
      .set('X-Twilio-Signature', signature ?? twilioSignature(TOKEN, `${BASE}${path}`, params))
      .send(params);
  const tokenOf = (url: string) => url.split('/order-calls/')[1].split('/')[0];
  const onlineOrder = async () => (await createOrder(t, w, { channel: 'ONLINE', status: 'CONFIRMED', customerUserId: null, publish: false })).orderId;

  it('owner saves the phone; it comes back masked', async () => {
    const res = await owner.put(`/v1/businesses/${w.businessId}/order-calls`, { enabled: true, phone: '050 123 4567' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ available: true, enabled: true, phoneMasked: '•••• 4567' });
    expect((await owner.put(`/v1/businesses/${w.businessId}/order-calls`, { enabled: true, phone: '12' })).status).toBe(422);
  });

  it('one call per order, even when the event is delivered twice', async () => {
    const orderId = await onlineOrder();
    await deliver(confirmed(orderId));
    await deliver(confirmed(orderId));
    await waitFor(orderId, 'CALLED');
    expect(dialed).toHaveLength(1);
    expect(dialed[0].to).toBe('+971501234567');
    expect(dialed[0].url).toMatch(/^https:\/\/liwa\.test\/v1\/phone\/order-calls\/[A-Za-z0-9_-]{43}\/script$/);
    expect(await t.db.query(`SELECT 1 FROM order_calls WHERE order_id = $1`, [orderId])).toHaveLength(1);
  });

  it('no call for an in-store sale or when calls are off', async () => {
    const sale = await onlineOrder();
    await deliver(confirmed(sale, 'IN_STORE'));
    await owner.put(`/v1/businesses/${w.businessId}/order-calls`, { enabled: false });
    const orderId = await onlineOrder();
    await deliver(confirmed(orderId));
    await new Promise((r) => setTimeout(r, 100));
    expect(dialed).toHaveLength(0);
    expect(await t.db.query(`SELECT 1 FROM order_calls WHERE order_id = ANY($1)`, [[sale, orderId]])).toHaveLength(0);
    await owner.put(`/v1/businesses/${w.businessId}/order-calls`, { enabled: true });
  });

  it('never dials without the Fish Audio clip', async () => {
    fishOk = false;
    const orderId = await onlineOrder();
    await deliver(confirmed(orderId));
    await waitFor(orderId, 'QUEUED');
    await new Promise((r) => setTimeout(r, 100));
    expect(dialed).toHaveLength(0);
  });

  it('rejects a bad signature; the script only plays Fish Audio clips', async () => {
    const orderId = await onlineOrder();
    await deliver(confirmed(orderId));
    await waitFor(orderId, 'CALLED');
    const token = tokenOf(dialed[0].url);
    const path = `/v1/phone/order-calls/${token}/script`;
    expect((await twilio(path, { CallSid: 'CA1' }, 'forged')).status).toBe(403);
    const res = await twilio(path, { CallSid: 'CA1' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/xml');
    expect(res.text).toContain(`<Play>${BASE}/v1/phone/order-calls/${token}/clip/main</Play>`);
    expect(res.text).toContain('<Gather numDigits="1"');
    expect(res.text).not.toContain('<Say');
    const clip = await request(t.app.getHttpServer()).get(`/v1/phone/order-calls/${token}/clip/main`);
    expect(clip.status).toBe(200);
    expect(clip.headers['content-type']).toContain('audio/mpeg');
  });

  it('a webhook with no signature is refused, unless the trial setting is on (and a forged one is still refused)', async () => {
    const orderId = await onlineOrder();
    await deliver(confirmed(orderId));
    await waitFor(orderId, 'CALLED');
    const token = tokenOf(dialed[0].url);
    const path = `/v1/phone/order-calls/${token}/script`;
    const unsigned = () => request(t.app.getHttpServer()).post(path).type('form').send({ CallSid: 'CA1' });
    expect((await unsigned()).status).toBe(403);
    const env = t.app.get(AppConfig).env as unknown as Record<string, unknown>;
    env.TWILIO_TRIAL_UNSIGNED_WEBHOOKS = true;
    try {
      const res = await unsigned();
      expect(res.status).toBe(200);
      expect(res.text).toContain(`/order-calls/${token}/clip/main</Play>`);
      expect((await twilio(path, { CallSid: 'CA1' }, 'forged')).status).toBe(403);
      const unknown = await request(t.app.getHttpServer()).post(`/v1/phone/order-calls/${'x'.repeat(43)}/script`).type('form').send({});
      expect(unknown.text).toContain('<Hangup/>');
    } finally {
      env.TWILIO_TRIAL_UNSIGNED_WEBHOOKS = false;
    }
  });

  it('keypress 1 moves CONFIRMED → PREPARING; a forged keypress changes nothing', async () => {
    const orderId = await onlineOrder();
    await deliver(confirmed(orderId));
    await waitFor(orderId, 'CALLED');
    const path = `/v1/phone/order-calls/${tokenOf(dialed[0].url)}/keypress`;
    expect((await twilio(path, { Digits: '1' }, 'forged')).status).toBe(403);
    expect((await t.db.one(`SELECT status FROM orders WHERE id = $1`, [orderId])).status).toBe('CONFIRMED');
    const other = await twilio(path, { Digits: '2' });
    expect(other.text).toContain('<Redirect');
    const res = await twilio(path, { Digits: '1' });
    expect(res.status).toBe(200);
    expect(res.text).toContain('/clip/done</Play>');
    expect((await t.db.one(`SELECT status FROM orders WHERE id = $1`, [orderId])).status).toBe('PREPARING');
    expect((await t.db.one(`SELECT status FROM order_calls WHERE order_id = $1`, [orderId])).status).toBe('PRESSED');
  });

  it('a cancelled order stays cancelled', async () => {
    const orderId = await onlineOrder();
    await deliver(confirmed(orderId));
    await waitFor(orderId, 'CALLED');
    await setOrderStatus(t, orderId, 'CANCELLED', { publish: false });
    const res = await twilio(`/v1/phone/order-calls/${tokenOf(dialed[0].url)}/keypress`, { Digits: '1' });
    expect(res.text).toContain('<Hangup/>');
    expect((await t.db.one(`SELECT status FROM orders WHERE id = $1`, [orderId])).status).toBe('CANCELLED');
  });

  it('expired or unknown token: hang up, no clip', async () => {
    const fake = 'A'.repeat(43);
    expect((await twilio(`/v1/phone/order-calls/${fake}/script`, {})).text).toContain('<Hangup/>');
    expect((await request(t.app.getHttpServer()).get(`/v1/phone/order-calls/${fake}/clip/main`)).status).toBe(404);
  });

  it('test call dials the saved number', async () => {
    const res = await owner.post(`/v1/businesses/${w.businessId}/order-calls/test`);
    expect(res.status).toBe(202);
    expect(dialed).toHaveLength(1);
    expect(dialed[0].to).toBe('+971501234567');
  });
});
