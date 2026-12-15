#!/usr/bin/env node
/**
 * Live smoke test against a RUNNING local API with the demo world seeded (`pnpm demo:reset`).
 * Drives the P0 loop over real HTTP with cookies + CSRF exactly as a browser client would:
 *   public discovery → cashier OTP login → draft + open checkout (QR) → visitor login → resolve + claim QR
 *   → cashier records cash with handover → order COMPLETED → passport stamp appears (outbox worker in the API)
 *   → visitor sees order + receipt.
 * Usage: node scripts/smoke-demo.mjs [baseUrl]   (default http://localhost:4000)
 * Needs APP_ENV=local, OTP_PROVIDER=dev-inbox, DEMO_FEATURES_ENABLED=true, RUN_OUTBOX_IN_API=true.
 */
import { randomUUID } from 'node:crypto';

const BASE = (process.argv[2] ?? 'http://localhost:4000').replace(/\/+$/, '');
const DEMO = {
  business: '00000000-0000-4000-8000-000000000100',
  branch: '00000000-0000-4000-8000-000000000200',
  variant: '00000000-0000-4000-8000-000000000400',
  passportProgram: '00000000-0000-4000-8000-000000000002',
  cashier: 'cashier@example.invalid',
  visitor: 'visitor@example.invalid',
};

/**
 * End-to-end proof that the QR a customer scans points at the public app: the checkoutUrl must start with
 * `<origin>/pay#`. The origin is EXPECT_PUBLIC_ORIGIN, else the base URL when it is not loopback (a deployed site serves
 * the app and the API on one origin, e.g. `node scripts/smoke-demo.mjs https://tatweer.42studio.fit`). Locally the API
 * (:4000) and the app (:3000) differ, so without EXPECT_PUBLIC_ORIGIN only the `/pay#` shape is enforced. The token
 * after `#` is never printed.
 */
function checkCheckoutUrlOrigin(checkoutUrl) {
  const loopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(BASE);
  const expected = (process.env.EXPECT_PUBLIC_ORIGIN ?? (loopback ? '' : BASE)).replace(/\/+$/, '');
  const shown = typeof checkoutUrl === 'string' ? checkoutUrl.slice(0, checkoutUrl.indexOf('#') + 1 || undefined) : String(checkoutUrl);
  if (!expected) {
    if (typeof checkoutUrl !== 'string' || !/^https?:\/\/[^/#]+\/pay#.+/.test(checkoutUrl)) {
      throw new Error(`checkoutUrl ${shown}… is not a <origin>/pay#<token> link`);
    }
    step(`checkoutUrl shape ok (${shown}…); origin not enforced on loopback, set EXPECT_PUBLIC_ORIGIN to enforce it`);
    return;
  }
  if (typeof checkoutUrl !== 'string' || !checkoutUrl.startsWith(`${expected}/pay#`)) {
    throw new Error(`checkoutUrl ${shown}… does not start with ${expected}/pay# (EXPECT_PUBLIC_ORIGIN=${process.env.EXPECT_PUBLIC_ORIGIN ?? '(unset)'}, base ${BASE})`);
  }
  step(`checkoutUrl points at ${expected}/pay#`);
}

class Actor {
  constructor(name) {
    this.name = name;
    this.cookies = new Map();
    this.csrfToken = undefined;
  }
  async call(method, path, { body, idempotent = false, ifMatch } = {}) {
    const headers = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && this.csrfToken) headers['x-csrf-token'] = this.csrfToken;
    if (idempotent) headers['idempotency-key'] = `smoke-${randomUUID()}`;
    if (ifMatch !== undefined) headers['if-match'] = `"${ifMatch}"`;
    const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const v = pair.slice(i + 1);
      if (v) this.cookies.set(pair.slice(0, i), v);
      else this.cookies.delete(pair.slice(0, i));
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : undefined;
    return { status: res.status, body: json, headers: res.headers };
  }
  async expect(status, method, path, opts) {
    const r = await this.call(method, path, opts);
    if (r.status !== status) throw new Error(`${this.name}: ${method} ${path} → ${r.status} (expected ${status}) ${JSON.stringify(r.body)}`);
    return r.body;
  }
  async refreshCsrf() {
    this.csrfToken = (await this.expect(200, 'GET', '/v1/auth/csrf')).data.csrfToken;
  }
  async login(email) {
    await this.refreshCsrf();
    const ch = await this.expect(202, 'POST', '/v1/auth/otp/request', { body: { identifier: email, channel: 'EMAIL', purpose: 'LOGIN' } });
    const inbox = await this.expect(200, 'GET', `/v1/dev/otp-inbox/latest?destination=${encodeURIComponent(email)}`);
    const user = await this.expect(200, 'POST', '/v1/auth/otp/verify', {
      body: { challengeId: ch.data.challengeId, code: inbox.data.code, termsVersion: '2026-12-01', locale: 'en' },
    });
    await this.refreshCsrf(); // CSRF is bound to the new session
    return user.data;
  }
}

const step = (msg) => console.log(`✔ ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const anon = new Actor('anon');
  await anon.expect(200, 'GET', '/health/ready');
  const regions = await anon.expect(200, 'GET', '/v1/regions');
  const list = await anon.expect(200, 'GET', '/v1/businesses?limit=20');
  step(`public discovery: ${regions.data.length} region(s), ${list.data.length} verified business(es)`);
  const products = await anon.expect(200, 'GET', `/v1/businesses/${DEMO.business}/products`);
  step(`storefront products for Demo Palm Pantry: ${products.data.length}`);

  const cashier = new Actor('cashier');
  await cashier.login(DEMO.cashier);
  step('cashier signed in through the dev OTP inbox');

  const draft = await cashier.expect(201, 'POST', `/v1/businesses/${DEMO.business}/checkouts`, {
    body: { branchId: DEMO.branch, lines: [{ variantId: DEMO.variant, quantity: 2 }] },
    idempotent: true,
  });
  const opened = await cashier.expect(201, 'POST', `/v1/businesses/${DEMO.business}/checkouts/${draft.data.id}/open`, {
    idempotent: true,
    ifMatch: draft.data.version,
  });
  checkCheckoutUrlOrigin(opened.data.checkoutUrl);
  const token = opened.data.checkoutUrl.slice(opened.data.checkoutUrl.indexOf('#') + 1);
  step(`checkout opened: total ${opened.data.checkout.money.totalMinor} fils, QR link issued`);

  const visitor = new Actor('visitor');
  await visitor.login(DEMO.visitor);
  const preview = await visitor.expect(200, 'GET', `/v1/checkout-links/${token}`);
  const claimed = await visitor.expect(201, 'POST', `/v1/checkout-links/${token}/claim`, {
    body: { acceptedVersion: preview.data.version ?? preview.data.checkout?.version, confirmedMerchantAndTotal: true },
    idempotent: true,
  });
  step(`visitor resolved and claimed the QR (checkout ${claimed.data.status})`);

  const paid = await cashier.expect(201, 'POST', `/v1/businesses/${DEMO.business}/checkouts/${claimed.data.id}/confirm-manual-payment`, {
    body: { method: 'CASH', tenderedMinor: claimed.data.money.totalMinor, handoverConfirmed: true, acceptedVersion: claimed.data.version },
    idempotent: true,
  });
  const orderId = paid.data.checkout.orderIds[0];
  step(`cash recorded with handover: checkout ${paid.data.checkout.status}, order ${orderId}`);

  let stamp;
  for (let i = 0; i < 40; i++) {
    const r = await visitor.call('GET', `/v1/me/passport?programId=${DEMO.passportProgram}`);
    stamp = r.status === 200 ? r.body.data.stamps.find((x) => x.orderId === orderId) : undefined;
    if (stamp) {
      break;
    }
    await sleep(500);
  }
  if (!stamp) throw new Error('passport stamp did not appear within 20s (is RUN_OUTBOX_IN_API=true and the demo passport program seeded?)');
  step(`passport stamp awarded by the outbox worker for this order (${stamp.kind}/${stamp.channel}, ${stamp.assurance})`);

  const order = await visitor.expect(200, 'GET', `/v1/orders/${orderId}`);
  const receipt = await visitor.expect(200, 'GET', `/v1/orders/${orderId}/receipt`);
  step(`visitor sees order ${order.data.status} and receipt total ${receipt.data.order.money.totalMinor} fils`);

  const stranger = new Actor('stranger');
  await stranger.refreshCsrf();
  const denied = await stranger.call('GET', `/v1/orders/${orderId}`);
  if (denied.status !== 401 && denied.status !== 404) throw new Error(`anonymous order read returned ${denied.status}`);
  step(`anonymous order read refused (${denied.status})`);
  console.log('\nSMOKE OK');
}

main().catch((err) => {
  console.error(`\nSMOKE FAILED: ${err.message}`);
  process.exit(1);
});
