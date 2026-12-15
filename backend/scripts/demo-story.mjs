#!/usr/bin/env node
/**
 * Demo story for the finals (critic B5 + §4, platform-deploy §8.3). It builds the lived-in demo world on top of
 * `pnpm demo:seed` + `pnpm demo:content`, using only the REAL API (cookies + CSRF + Idempotency-Key + If-Match), so
 * every domain rule runs. Steps are tagged by area:
 *   [access]     Sidr Honey House application (rejected once, resubmitted, pending), a SUSPENDED stall, owner1 as
 *                MANAGER at Moreeb Weaves, a pending team invitation at Al Hamra Dates;
 *   [catalog]    an evening branch (until 22:00 UAE), fixture branch end dates at UAE end of day, new products with
 *                photos (multi-variant, low stock, sold out, a draft), shop covers and public contacts;
 *   [engage]     offers (active, scheduled, BOGO), Live Liwa posts (one VIDEO), events (merchant + regional "Return to
 *                Liwa"), a VISIT challenge, a Al Hamra Dates EXPERIENCE reward, follows, opt-ins, newsletters;
 *   [money]      Liwa Box hygiene (UAE end dates, cutoff, friendlier pickup copy, 2 per item), stall sales for three
 *                visitors with reviews, replies, refunds (partial, full → reversed stamp, cash left REQUESTED), a READY
 *                pickup, a wallet order awaiting handover, an ENDED challenge whose only reward is used up, Liwa Box A
 *                (completed, settlements, one simulated release) and B (one delayed shop, one item refund), reports,
 *                a support case, walk-in "history" sales, and the second BOX campaign (3 of 4 shops accepted).
 * Idempotent: every step looks for its marker first and prints "already present". Exits 1 on the first failure with
 * the API response body. Nothing here prints OTP codes, invitation or checkout tokens, or cookies.
 *
 * Usage: node scripts/demo-story.mjs [baseUrl]   (default http://localhost:4000)
 * Needs APP_ENV=local|demo, OTP_PROVIDER=dev-inbox, DEMO_FEATURES_ENABLED=true, PAYMENT_PROVIDER=simulator, the demo
 * seed with owner5/owner6/visitor3 (pnpm demo:seed after the fixture update) and demo:content. Run it between 15 and
 * 24 Dec 2026 (the finals events are on 26–27 Dec). Then, optionally, `scripts/demo-story-backdate.sql` (psql) spreads
 * the walk-in history sales over the 6 days before the day it runs (so 7-day charts show a week).
 * Logins: 11 accounts, one OTP each, signed in only when first needed; a 429 is waited out (retryAfterSeconds).
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.argv[2] ?? 'http://localhost:4000').replace(/\/+$/, '');
const here = path.dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(fs.readFileSync(path.resolve(here, '../../docs/Liwa-Documentation-v1.0/docs/examples/demo-fixtures.json'), 'utf8'));
const MEDIA_DIR = path.join(here, 'demo-media');

// ------------------------------------------------------------------------------------------------ fixed facts

const fid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REGION = fx.passportProgram.regionId;
const PROGRAM = fx.passportProgram.id;
const BIZ = { pp: fid(100), dc: fid(101), or: fid(102), hw: fid(103), sidr: fid(104), souq: fid(105) };
const BRANCH = { pp: fid(200), dc: fid(201), or: fid(202), hw: fid(203) };
/** Fixture (box campaign) variants: only ever bought inside a Liwa Box; never edited, stocked or discounted here. */
const BOXV = {
  datesPack: fid(400), honeyJar: fid(401), coffeePack: fid(402), coaster: fid(403), soap: fid(404), bookmark: fid(405),
  roasted: fid(406), spice: fid(407), syrup: fid(408), pottery: fid(409), print: fid(410), pouch: fid(411),
};
const ACCOUNT = { owner1: 20, owner2: 21, owner3: 22, owner4: 23, owner5: 24, owner6: 25, visitor: 10, visitor2: 11, visitor3: 12, cashier: 30, operator: 40 };
const OWNER_OF = { pp: 'owner1', dc: 'owner2', or: 'owner3', hw: 'owner4' };
const SHOP_NAME = Object.fromEntries(fx.businesses.map((b) => [b.id, b.name.en]));
const shopName = (shop) => SHOP_NAME[BIZ[shop]] ?? shop;

/** End dates are stored as the UAE end of day (UTC+4), not 23:59:59Z (which shows as 03:59 the next day in the UAE). */
const UAE_END_JAN = '2027-01-31T19:59:59Z';
const UAE_END_FEB = '2027-02-28T19:59:59Z';
const BOX_CUTOFF = '2027-01-29T19:59:59Z';
const ASSURANCE = ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'];
const FRIENDLY_PICKUP =
  'Collect your box at the Demo community collection desk, any day from 10:00 to 20:00, once the app says it is ready. ' +
  'Show the order reference from your receipt. Simulated pickup: no real booking or delivery.';
const MAIN_CHALLENGE_TITLE = fx.challenge.title.en;
const BOX_NAME = fx.campaign.name.en;

// ------------------------------------------------------------------------------------------------ HTTP actor

class Actor {
  constructor(name) {
    this.name = name;
    this.cookies = new Map();
    this.csrfToken = undefined;
  }
  /** Every non-GET call carries an Idempotency-Key (fresh, or the exact string given). A short 429 is waited out. */
  async call(method, p, { body, idempotent, ifMatch } = {}) {
    const key = method === 'GET' ? undefined : typeof idempotent === 'string' ? idempotent : `demo-story-${randomUUID()}`;
    for (let attempt = 0; ; attempt++) {
      const headers = { accept: 'application/json' };
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
      if (method !== 'GET' && this.csrfToken) headers['x-csrf-token'] = this.csrfToken;
      if (key) headers['idempotency-key'] = key;
      if (ifMatch !== undefined) headers['if-match'] = `"${ifMatch}"`;
      const res = await fetch(`${BASE}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const c of res.headers.getSetCookie?.() ?? []) {
        const [pair] = c.split(';');
        const i = pair.indexOf('=');
        const v = pair.slice(i + 1);
        if (v) this.cookies.set(pair.slice(0, i), v);
        else this.cookies.delete(pair.slice(0, i));
      }
      const text = await res.text();
      let json;
      try {
        json = text ? JSON.parse(text) : undefined;
      } catch {
        json = text;
      }
      const wait = retryAfter(json);
      if (res.status === 429 && wait !== null && wait <= 120 && attempt < 3) {
        console.log(`  … rate limited on ${method} ${shown(p)}; waiting ${wait} s`);
        await sleep(wait * 1000);
        continue;
      }
      return { status: res.status, body: json, headers: res.headers };
    }
  }
  async expect(status, method, p, opts) {
    const r = await this.call(method, p, opts);
    if (r.status !== status) throw new Error(`${this.name}: ${method} ${shown(p)} → ${r.status} (expected ${status}) ${JSON.stringify(r.body)}`);
    return r.body;
  }
  /** Any 2xx. */
  async ok(method, p, opts) {
    const r = await this.call(method, p, opts);
    if (r.status < 200 || r.status > 299) throw new Error(`${this.name}: ${method} ${shown(p)} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body ?? {};
  }
  /** Every item of a cursor-paginated list endpoint. */
  async listAll(p) {
    const items = [];
    let cursor = null;
    do {
      const sep = p.includes('?') ? '&' : '?';
      const r = await this.call('GET', `${p}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      // A few lists are not paginated and reject unknown query fields: read them whole.
      if (r.status === 400 && !cursor) return (await this.expect(200, 'GET', p)).data;
      if (r.status !== 200) throw new Error(`${this.name}: GET ${p} → ${r.status} ${JSON.stringify(r.body)}`);
      items.push(...r.body.data);
      cursor = r.body.page?.nextCursor ?? null;
    } while (cursor);
    return items;
  }
  async refreshCsrf() {
    this.csrfToken = (await this.expect(200, 'GET', '/v1/auth/csrf')).data.csrfToken;
  }
  /**
   * OTP sign-in through the dev inbox. No termsVersion is sent: an existing fixture account signs in, while a missing
   * one is refused (TERMS_REQUIRED) instead of being created, so the story never adds a non-fixture user.
   */
  async login(email) {
    await this.refreshCsrf();
    const ch = await this.requestOtp(email);
    const inbox = await this.expect(200, 'GET', `/v1/dev/otp-inbox/latest?destination=${encodeURIComponent(email)}`);
    const r = await this.call('POST', '/v1/auth/otp/verify', { body: { challengeId: ch.data.challengeId, code: inbox.data.code, locale: 'en' } });
    if (r.status === 422 && r.body?.error?.code === 'TERMS_REQUIRED') {
      throw new Error(`${email} does not exist on ${BASE}. Run \`pnpm demo:seed\` with the current demo-fixtures.json first.`);
    }
    if (r.status < 200 || r.status > 299) throw new Error(`${this.name}: POST /v1/auth/otp/verify → ${r.status} ${JSON.stringify(r.body)}`);
    await this.refreshCsrf(); // CSRF is bound to the new session
    return r.body.data;
  }
  /** OTP request; waits out the resend cooldown and the per-identifier / per-IP limits (up to 16 minutes). */
  async requestOtp(email) {
    const p = '/v1/auth/otp/request';
    for (let attempt = 0; ; attempt++) {
      const r = await this.call('POST', p, { body: { identifier: email, channel: 'EMAIL', purpose: 'LOGIN' } });
      if (r.status === 202) return r.body;
      const wait = retryAfter(r.body);
      if (r.status !== 429 || wait === null || wait > 960 || attempt >= 3) {
        throw new Error(`${this.name}: POST ${p} → ${r.status} (expected 202) ${JSON.stringify(r.body)}`);
      }
      console.log(`  … waiting ${wait} s for the OTP rate limit of ${email}`);
      await sleep(wait * 1000);
    }
  }
}

/** A path as it may appear in logs: QR checkout and invitation tokens (credentials) are masked. */
const shown = (p) => p.replace(/(\/checkout-links\/)[^/?#]+/, '$1<token>').replace(/^(\/v1\/invitations\/)[^/?#]+/, '$1<token>');

function retryAfter(body) {
  const s = Number(body?.error?.details?.find?.((d) => d && d.retryAfterSeconds !== undefined)?.retryAfterSeconds);
  return Number.isFinite(s) && s >= 0 ? Math.ceil(s) + 1 : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (area, msg) => console.log(`✔ [${area}] ${msg}`);
const aed = (minor) => `AED ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const iso = (ms) => new Date(ms).toISOString();
const sameInstant = (a, b) => !!a && !!b && Date.parse(a) === Date.parse(b);
const uae = (at) =>
  new Date(Date.parse(at) + 4 * 3600_000).toISOString().replace('T', ' ').slice(0, 16) + ' UAE';

async function until(label, fn, { timeoutMs = 30_000, everyMs = 500 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s waiting for ${label}`);
    await sleep(everyMs);
  }
}

/** Signed-in actors by account name, created on first use (one OTP per account per run). */
const sessions = new Map();
async function as(who) {
  if (!sessions.has(who)) {
    const n = ACCOUNT[who];
    const user = fx.users.find((u) => u.id === fid(n));
    if (!user) throw new Error(`demo-fixtures.json has no ${who} (…${n}); update the fixture and run pnpm demo:seed`);
    const a = new Actor(who);
    const me = await a.login(user.email);
    const signedIn = me?.user?.id ?? me?.id ?? me?.userId;
    if (signedIn && signedIn !== user.id) throw new Error(`${user.email} signed in as ${signedIn}, not the fixture user ${user.id}`);
    sessions.set(who, a);
  }
  return sessions.get(who);
}
const emailOf = (who) => fx.users.find((u) => u.id === fid(ACCOUNT[who]))?.email;

/** "variantId×qty" multiset of order or request lines (an order's marker together with buyer, shop and channel). */
const sigOf = (lines) => lines.map((l) => `${l.variantId}x${l.quantity}`).sort().join(',');
const sigPairs = (pairs) => sigOf(pairs.map(([variantId, quantity]) => ({ variantId, quantity })));

// ------------------------------------------------------------------------------------------------ media

const mediaMemo = new Map();

/** Upload through the real flow (intent → signed PUT → complete → checks) and wait until the asset is APPROVED. */
async function uploadMedia(owner, businessId, { filename, bytes, kind, mimeType, alt }) {
  const intent = (
    await owner.ok('POST', '/v1/media/upload-intents', {
      body: { businessId, regionId: REGION, kind, mimeType, sizeBytes: bytes.length, filename, ...(alt ? { altText: alt } : {}) },
    })
  ).data;
  // The signed upload URL is a credential: it is used here and never printed.
  const put = await fetch(intent.uploadUrl, { method: 'PUT', headers: intent.requiredHeaders ?? { 'content-type': mimeType }, body: bytes });
  if (!put.ok) throw new Error(`${owner.name}: upload of ${filename} → ${put.status} ${await put.text()}`);
  await owner.ok('POST', `/v1/media/${intent.assetId}/complete`);
  await until(
    `${filename} to pass the media checks`,
    async () => {
      const s = (await owner.ok('GET', `/v1/media/${intent.assetId}`)).data;
      if (s.status === 'REJECTED' || s.status === 'QUARANTINED') throw new Error(`${filename} was ${s.status}: ${s.reason ?? 'no reason'}`);
      return s.status === 'APPROVED';
    },
    { timeoutMs: kind === 'VIDEO' ? 180_000 : 30_000, everyMs: kind === 'VIDEO' ? 2000 : 500 },
  );
  return intent.assetId;
}

/** A photo or the reel from scripts/demo-media, uploaded once per business per run. */
async function demoMedia(owner, businessId, file, alt) {
  const key = `${businessId}:${file}`;
  if (!mediaMemo.has(key)) {
    const isVideo = file.endsWith('.mp4');
    const bytes = fs.readFileSync(path.join(MEDIA_DIR, file));
    const id = await uploadMedia(owner, businessId, {
      filename: file,
      bytes,
      kind: isVideo ? 'VIDEO' : 'IMAGE',
      mimeType: isVideo ? 'video/mp4' : 'image/jpeg',
      alt: { en: alt },
    });
    mediaMemo.set(key, id);
  }
  return mediaMemo.get(key);
}

/** A one-page, plain-text PDF (no scripts, actions or attachments) used as synthetic verification evidence. */
function evidencePdf(lines) {
  const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const text = ['BT', '/F1 15 Tf', '72 770 Td', '20 TL', ...lines.map((l) => `(${esc(l)}) Tj T*`), 'ET'].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function uploadEvidence(owner, businessId, filename, lines) {
  return uploadMedia(owner, businessId, { filename, bytes: evidencePdf(lines), kind: 'DOCUMENT', mimeType: 'application/pdf' });
}

// ------------------------------------------------------------------------------------------------ [access]

/** Sidr Honey House: submission 1 REJECTED by the operator, submission 2 waiting in the admin verification queue. */
async function ensureSidrApplication() {
  const owner5 = await as('owner5');
  for (let round = 0; round < 6; round++) {
    const biz = (await owner5.ok('GET', `/v1/businesses/${BIZ.sidr}/management`)).data;
    const history = await owner5.listAll(`/v1/businesses/${BIZ.sidr}/verifications`);
    const n = history.length;
    if (biz.status === 'VERIFIED' || (biz.status === 'PENDING_REVIEW' && n >= 2)) {
      if (!round) step('access', `${biz.name.en}: application already present (${biz.status}, ${n} submissions, the first one rejected)`);
      return biz.status;
    }
    if (biz.status === 'PENDING_REVIEW') {
      const operator = await as('operator');
      await operator.ok('POST', `/v1/admin/regions/${REGION}/businesses/${BIZ.sidr}/verification`, {
        body: { decision: 'REJECTED', reason: 'The photo of the home producer permit is unreadable. Please upload a clearer copy. (Demo decision)' },
      });
      step('access', `${biz.name.en}: operator rejected submission ${n} (unreadable permit photo)`);
      continue;
    }
    if (biz.status === 'DRAFT' || biz.status === 'REJECTED') {
      const docId = await uploadEvidence(owner5, BIZ.sidr, `demo-sidr-permit-${n + 1}.pdf`, [
        'Demo verification evidence (synthetic)',
        'Demo Sidr Honey House - home producer permit',
        `Submission ${n + 1}${n ? ' - clearer copy' : ''}`,
        'Not a real document. Liwa demo environment only.',
      ]);
      await owner5.ok('POST', `/v1/businesses/${BIZ.sidr}/submit-verification`, {
        body: {
          evidenceMediaIds: [docId],
          producerType: 'HOME_PRODUCER',
          notes: n ? 'Clearer copy of the permit attached. Synthetic demo application.' : 'Synthetic demo application.',
        },
      });
      step('access', `${biz.name.en}: owner5 submitted application ${n + 1} with a PDF permit (PENDING_REVIEW)`);
      continue;
    }
    throw new Error(`${biz.name.en} is ${biz.status}; the story expects DRAFT, REJECTED, PENDING_REVIEW or VERIFIED`);
  }
  throw new Error('Sidr Honey House application did not settle');
}

/** Old Souq Stall: verified, then SUSPENDED by the operator (shows reinstate in the admin app). */
async function ensureSuspendedStall() {
  const owner6 = await as('owner6');
  for (let round = 0; round < 5; round++) {
    const biz = (await owner6.ok('GET', `/v1/businesses/${BIZ.souq}/management`)).data;
    if (biz.status === 'SUSPENDED') {
      if (!round) step('access', `${biz.name.en}: already present (SUSPENDED, can be reinstated in the admin app)`);
      return;
    }
    const operator = await as('operator');
    if (biz.status === 'DRAFT' || biz.status === 'REJECTED') {
      const docId = await uploadEvidence(owner6, BIZ.souq, 'demo-souq-licence.pdf', [
        'Demo verification evidence (synthetic)',
        'Demo Old Souq Stall - market stall licence',
        'Not a real document. Liwa demo environment only.',
      ]);
      await owner6.ok('POST', `/v1/businesses/${BIZ.souq}/submit-verification`, {
        body: { evidenceMediaIds: [docId], producerType: 'MARKET_STALL', notes: 'Synthetic demo application.' },
      });
      step('access', `${biz.name.en}: owner6 submitted an application`);
    } else if (biz.status === 'PENDING_REVIEW') {
      await operator.ok('POST', `/v1/admin/regions/${REGION}/businesses/${BIZ.souq}/verification`, {
        body: { decision: 'APPROVED', reason: 'Licence checked. (Demo decision)' },
      });
      step('access', `${biz.name.en}: operator approved it (VERIFIED)`);
    } else if (biz.status === 'VERIFIED') {
      await operator.ok('POST', `/v1/admin/regions/${REGION}/businesses/${BIZ.souq}/suspend`, {
        body: { reason: 'Temporarily suspended while a reported food-safety issue is checked. (Demo decision)' },
      });
      step('access', `${biz.name.en}: operator suspended it (SUSPENDED)`);
    } else {
      throw new Error(`${biz.name.en} is ${biz.status}; cannot bring it to SUSPENDED`);
    }
  }
  throw new Error('Old Souq Stall did not reach SUSPENDED');
}

/** owner1 also works at Moreeb Weaves as MANAGER (business switcher), through invite → dev inbox → accept. */
async function ensureOwner1Manager(anon) {
  const owner1 = await as('owner1');
  const body = await owner1.ok('GET', '/v1/me/memberships');
  const mine = ((body.data ?? body).businessMemberships ?? []).filter((m) => !m.status || m.status === 'ACTIVE');
  if (mine.some((m) => m.businessId === BIZ.dc)) {
    step('access', `owner1 is already a member of ${shopName('dc')} (${mine.find((m) => m.businessId === BIZ.dc).role})`);
    return;
  }
  const owner2 = await as('owner2');
  const email = emailOf('owner1');
  const inboxOf = async () => {
    const r = await anon.call('GET', `/v1/dev/invitation-inbox/latest?destination=${encodeURIComponent(email)}`);
    const d = r.status === 200 ? r.body?.data : null;
    return d && d.businessId === BIZ.dc && d.status === 'PENDING' ? d : null;
  };
  let invite = await inboxOf();
  if (!invite) {
    await owner2.ok('POST', `/v1/businesses/${BIZ.dc}/invitations`, {
      body: {
        identifier: email,
        role: 'MANAGER',
        permissions: ['products.write', 'inventory.adjust', 'media.upload', 'content.write', 'content.publish', 'offers.manage', 'reviews.reply', 'analytics.read'],
        branchIds: [],
        allBranches: true,
      },
    });
    invite = await until('the invitation in the dev invitation inbox', inboxOf, { timeoutMs: 10_000 });
  }
  // The token is a credential: it goes straight into the accept call and is never printed.
  await owner1.ok('POST', `/v1/invitations/${encodeURIComponent(invite.token)}/accept`);
  step('access', `owner1 accepted owner2's invitation: MANAGER at ${shopName('dc')} (all branches)`);
}

/** A pending STAFF invitation on the Al Hamra Dates team screen. */
async function ensurePendingInvitation() {
  const owner1 = await as('owner1');
  const pending = (await owner1.listAll(`/v1/businesses/${BIZ.pp}/invitations`)).filter(
    (i) => i.status === 'PENDING' && Date.parse(i.expiresAt) > Date.now() + 86_400_000,
  );
  if (pending.length) {
    step('access', `pending team invitation at ${shopName('pp')} already present (${pending[0].role ?? 'STAFF'}, ${pending[0].destinationHint ?? 'masked'})`);
    return;
  }
  await owner1.ok('POST', `/v1/businesses/${BIZ.pp}/invitations`, {
    body: {
      identifier: 'helper@example.invalid',
      role: 'STAFF',
      permissions: ['payments.confirm_manual', 'receipts.issue_claim', 'orders.read'],
      branchIds: [BRANCH.pp],
      allBranches: false,
    },
  });
  step('access', `owner1 invited helper@example.invalid as STAFF at ${shopName('pp')} (left pending)`);
}

// ------------------------------------------------------------------------------------------------ [catalog]

const EVENING_BRANCH = {
  name: 'Demo evening stall',
  kind: 'PERMANENT',
  publicAddress: 'Demo location 5, illustrative Liwa test area (evening stall)',
  coordinates: { latitude: 23.1085, longitude: 53.7772 },
  timezone: 'Asia/Dubai',
  hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '09:00', closesLocal: '22:00', closesNextDay: false })),
};

/** A second, PERMANENT Al Hamra Dates branch open until 22:00 UAE, outside the cashier's branch scope. */
async function ensureEveningBranch() {
  const owner1 = await as('owner1');
  const branches = await owner1.listAll(`/v1/businesses/${BIZ.pp}/management/branches`);
  const existing = branches.find((b) => b.name === EVENING_BRANCH.name);
  if (existing) {
    step('catalog', `${shopName('pp')} "${existing.name}" already present (open 09:00–22:00 daily, ${existing.id})`);
    return existing.id;
  }
  const created = (await owner1.ok('POST', `/v1/businesses/${BIZ.pp}/branches`, { body: EVENING_BRANCH })).data;
  step('catalog', `${shopName('pp')} "${created.name}" created: PERMANENT, open 09:00–22:00 daily (not in the cashier's scope)`);
  return created.id;
}

/** The fixture branches end at the UAE end of 31 Jan (19:59:59Z), same hours. */
async function ensureBranchEndDates() {
  for (const shop of ['pp', 'dc', 'or', 'hw']) {
    const owner = await as(OWNER_OF[shop]);
    const b = (await owner.listAll(`/v1/businesses/${BIZ[shop]}/management/branches`)).find((x) => x.id === BRANCH[shop]);
    if (!b) throw new Error(`${shopName(shop)} has no fixture branch ${BRANCH[shop]}`);
    if (sameInstant(b.validUntil, UAE_END_JAN)) {
      step('catalog', `${shopName(shop)} collection point already ends ${uae(UAE_END_JAN)}`);
      continue;
    }
    await owner.ok('PATCH', `/v1/businesses/${BIZ[shop]}/branches/${b.id}`, {
      ifMatch: b.version,
      body: {
        name: b.name,
        kind: b.kind,
        publicAddress: b.publicAddress,
        coordinates: b.coordinates,
        timezone: b.timezone,
        ...(b.validFrom ? { validFrom: b.validFrom } : {}),
        validUntil: UAE_END_JAN,
        hours: b.hours.map((h) => ({ weekday: h.weekday, opensLocal: h.opensLocal, closesLocal: h.closesLocal, closesNextDay: h.closesNextDay })),
        status: b.status,
      },
    });
    step('catalog', `${shopName(shop)} collection point now ends ${uae(UAE_END_JAN)} (was ${b.validUntil})`);
  }
}

const synthetic = { en: 'Synthetic demo product with an invented price.', ar: 'منتج تجريبي بسعر مختلق.' };
const STORY_PRODUCTS = [
  {
    key: 'khalas', shop: 'pp', category: 'DATES',
    name: { en: 'Demo Khalas dates box', ar: 'علبة تمر خلاص تجريبية' },
    description: { en: `Soft Khalas dates packed at the stall, in a 500 g or a 1 kg box. ${synthetic.en}`, ar: `تمر خلاص طري معبأ في الركن، بعلبة 500 غرام أو كيلوغرام واحد. ${synthetic.ar}` },
    media: [['dates-heap.jpg', 'A heap of glossy Khalas dates'], ['dates-pile.jpg', 'Dark reddish-brown dates piled high']],
    variants: [
      { key: 'khalas500', sku: 'DEMO-STORY-PP-KHALAS-500G', label: '500 g', priceMinor: 3000, unit: 'box', stock: { pp: 60, ppEvening: 20 } },
      { key: 'khalas1kg', sku: 'DEMO-STORY-PP-KHALAS-1KG', label: '1 kg', priceMinor: 5500, unit: 'box', stock: { pp: 3 } },
    ],
  },
  {
    key: 'honey', shop: 'pp', category: 'HONEY',
    name: { en: 'Demo Golden honey bottle', ar: 'زجاجة عسل ذهبي تجريبية' },
    description: { en: `Golden wildflower honey in a 500 ml glass bottle. ${synthetic.en}`, ar: `عسل زهور بري ذهبي في زجاجة 500 مل. ${synthetic.ar}` },
    media: [['honey-bottles.jpg', 'Bottles of golden honey on a counter']],
    variants: [{ key: 'honey', sku: 'DEMO-STORY-PP-HONEY-500ML', label: '500 ml', priceMinor: 4500, unit: 'bottle', stock: { pp: 40, ppEvening: 10 } }],
  },
  {
    key: 'cookies', shop: 'pp', category: 'BAKERY', status: 'DRAFT',
    name: { en: 'Demo Date cookies' },
    description: { en: 'Soft date-filled cookies for the weekend market. Draft: price and photos still to come.' },
    media: [],
    variants: [],
  },
  {
    key: 'basket', shop: 'dc', category: 'CRAFTS',
    name: { en: 'Demo Palm-leaf basket', ar: 'سلة خوص تجريبية' },
    description: { en: `A medium basket woven from palm leaves, sturdy enough for the market. ${synthetic.en}`, ar: `سلة متوسطة منسوجة من خوص النخيل، متينة تناسب التسوق. ${synthetic.ar}` },
    media: [['basket-conical.jpg', 'A woven conical basket of natural fibres']],
    variants: [{ key: 'basket', sku: 'DEMO-STORY-DC-BASKET', label: 'Medium basket', priceMinor: 6000, unit: 'item', stock: { dc: 30 } }],
  },
  {
    key: 'mats', shop: 'dc', category: 'CRAFTS',
    name: { en: 'Demo Woven table mats', ar: 'مفارش مائدة منسوجة تجريبية' },
    description: { en: 'A set of four round woven table mats. Sold out until the next weaving day. Synthetic demo product.', ar: 'طقم من أربعة مفارش مائدة دائرية منسوجة. نفدت الكمية حتى يوم النسج القادم. منتج تجريبي.' },
    media: [['woven-mats.jpg', 'Four round woven mats']],
    variants: [{ key: 'mats', sku: 'DEMO-STORY-DC-MATS-4', label: 'Set of 4', priceMinor: 4000, unit: 'set', stock: { dc: 0 } }],
  },
  {
    key: 'cardamom', shop: 'or', category: 'COFFEE',
    name: { en: 'Demo Cardamom Arabic coffee', ar: 'قهوة عربية بالهيل تجريبية' },
    description: { en: `Lightly roasted Arabic coffee ground with green cardamom, 250 g. ${synthetic.en}`, ar: `قهوة عربية محمصة تحميصًا خفيفًا مطحونة مع الهيل الأخضر، 250 غرام. ${synthetic.ar}` },
    media: [['coffee-beans.jpg', 'Dark roasted coffee beans']],
    variants: [{ key: 'cardamom', sku: 'DEMO-STORY-OR-CARDAMOM-250G', label: '250 g', priceMinor: 3200, unit: 'pack', stock: { or: 50 } }],
  },
  {
    key: 'incense', shop: 'hw', category: 'INCENSE',
    name: { en: 'Demo Carved incense burner', ar: 'مبخرة منحوتة تجريبية' },
    description: { en: `A small carved wooden burner for bakhoor and incense. ${synthetic.en}`, ar: `مبخرة خشبية صغيرة منحوتة للبخور. ${synthetic.ar}` },
    media: [['incense-box.jpg', 'Incense smoke rising from a carved wooden burner']],
    variants: [{ key: 'incense', sku: 'DEMO-STORY-HW-INCENSE', label: 'Small burner', priceMinor: 7500, unit: 'item', stock: { hw: 20 } }],
  },
  {
    key: 'attar', shop: 'hw', category: 'PERFUME',
    name: { en: 'Demo Oud attar', ar: 'دهن عود تجريبي' },
    description: { en: `Oud perfume oil in a 6 ml bottle. ${synthetic.en}`, ar: `دهن عود في زجاجة 6 مل. ${synthetic.ar}` },
    media: [['perfume.jpg', 'A small bottle of perfume oil']],
    variants: [{ key: 'attar', sku: 'DEMO-STORY-HW-ATTAR-6ML', label: '6 ml', priceMinor: 9000, unit: 'bottle', stock: { hw: 15 } }],
  },
  {
    key: 'claypot', shop: 'hw', category: 'POTTERY',
    name: { en: 'Demo Hand-thrown clay pot', ar: 'إناء فخاري يدوي تجريبي' },
    description: { en: `A small hand-thrown clay pot with a dark finish. ${synthetic.en}`, ar: `إناء فخاري صغير مصنوع يدويًا بلون داكن. ${synthetic.ar}` },
    media: [['clay-pot-handthrown.jpg', 'A hand-thrown dark clay pot']],
    variants: [{ key: 'claypot', sku: 'DEMO-STORY-HW-CLAYPOT', label: 'Small pot', priceMinor: 5500, unit: 'item', stock: { hw: 20 } }],
  },
];

/** New products only (the 12 box products are never touched), with photos, variants and opening stock. */
async function ensureCatalog(eveningBranchId) {
  const VAR = {};
  const PROD = {};
  const branchOf = { pp: BRANCH.pp, ppEvening: eveningBranchId, dc: BRANCH.dc, or: BRANCH.or, hw: BRANCH.hw };
  for (const shop of ['pp', 'dc', 'or', 'hw']) {
    const owner = await as(OWNER_OF[shop]);
    const businessId = BIZ[shop];
    const catalog = await owner.listAll(`/v1/businesses/${businessId}/catalog`);
    for (const spec of STORY_PRODUCTS.filter((p) => p.shop === shop)) {
      let product = catalog.find((p) => p.name.en === spec.name.en);
      if (product) {
        step('catalog', `${shopName(shop)} product "${spec.name.en}" already present (${product.status}, ${product.media?.length ?? 0} photos)`);
      } else {
        const mediaIds = [];
        for (const [file, alt] of spec.media) mediaIds.push(await demoMedia(owner, businessId, file, alt));
        product = (
          await owner.ok('POST', `/v1/businesses/${businessId}/products`, {
            body: { name: spec.name, description: spec.description, category: spec.category, mediaIds, status: spec.status ?? 'ACTIVE' },
          })
        ).data;
        step('catalog', `${shopName(shop)} product "${spec.name.en}" created (${product.status}, ${mediaIds.length} photo${mediaIds.length === 1 ? '' : 's'})`);
      }
      PROD[spec.key] = product.id;
      for (const v of spec.variants) {
        let variant = (product.variants ?? []).find((x) => x.sku === v.sku);
        if (!variant) {
          variant = (
            await owner.ok('POST', `/v1/businesses/${businessId}/products/${product.id}/variants`, {
              body: { sku: v.sku, label: v.label, priceMinor: v.priceMinor, currency: 'AED', unit: v.unit },
            })
          ).data;
          step('catalog', `  variant ${v.label} at ${aed(v.priceMinor)} added`);
        }
        VAR[v.key] = variant.id;
      }
    }
    // Opening stock, only where the story variant has no stock record yet at that branch (re-runs never top up).
    const targets = STORY_PRODUCTS.filter((p) => p.shop === shop).flatMap((p) => p.variants.flatMap((v) => Object.entries(v.stock).map(([b, qty]) => ({ v, b, qty }))));
    const byBranch = new Map();
    for (const t of targets) byBranch.set(branchOf[t.b], [...(byBranch.get(branchOf[t.b]) ?? []), t]);
    for (const [branchId, list] of byBranch) {
      const balances = new Map((await owner.listAll(`/v1/businesses/${businessId}/inventory?branchId=${branchId}`)).map((x) => [x.variantId, x]));
      for (const { v, b, qty } of list) {
        const variantId = VAR[v.key];
        const where = b === 'ppEvening' ? `${EVENING_BRANCH.name}` : 'collection point';
        if (balances.has(variantId)) {
          step('catalog', `  stock of ${v.sku} at the ${where} already present (${balances.get(variantId).onHand} on hand)`);
          continue;
        }
        const adjust = (quantityDelta, reason) =>
          owner.ok('POST', `/v1/businesses/${businessId}/inventory/adjustments`, { body: { variantId, branchId, quantityDelta, reason } });
        if (qty > 0) {
          await adjust(qty, 'Demo story: opening stock');
        } else {
          await adjust(2, 'Demo story: opening stock');
          await adjust(-2, 'Demo story: sold out at the market');
        }
        step('catalog', `  stock of ${v.sku} at the ${where}: ${qty}${qty === 0 ? ' (sold out)' : qty <= 3 ? ' (low stock)' : ''}`);
      }
    }
  }
  return { VAR, PROD };
}

const PROFILES = {
  pp: { cover: ['date-palm-clusters.jpg', 'Clusters of orange dates on a palm'], contact: { email: 'palm-pantry@example.invalid', website: 'https://example.com/demo-palm-pantry' } },
  dc: { cover: ['woven-texture.jpg', 'Close-up of woven palm leaves'], contact: { email: 'dune-crafts@example.invalid' } },
  or: { cover: ['coffee-roasting-pot.jpg', 'Coffee beans roasting in a metal pot'], contact: { email: 'oasis-roastery@example.invalid', website: 'https://example.com/demo-oasis-roastery' } },
  hw: { cover: ['clay-pots-stacks.jpg', 'Stacks of terracotta and black clay pots'], contact: { email: 'heritage-workshop@example.invalid' } },
};

/** Cover photo and public contact (example.invalid / example.com only) on the four demo shops. */
async function ensureProfiles() {
  for (const shop of ['pp', 'dc', 'or', 'hw']) {
    const owner = await as(OWNER_OF[shop]);
    const biz = (await owner.ok('GET', `/v1/businesses/${BIZ[shop]}/management`)).data;
    // Servers without the `cover` field in this DTO: the contact (set in the same PATCH) marks the profile as done.
    const needsCover = 'cover' in biz ? !biz.cover : !biz.publicContact?.email;
    const needsContact = !biz.publicContact?.email;
    if (!needsCover && !needsContact) {
      step('catalog', `${shopName(shop)} cover photo and public contact already present`);
      continue;
    }
    const body = {};
    if (needsCover) body.coverMediaId = await demoMedia(owner, BIZ[shop], ...PROFILES[shop].cover);
    if (needsContact) body.publicContact = { ...(biz.publicContact ?? {}), ...PROFILES[shop].contact };
    await owner.ok('PATCH', `/v1/businesses/${BIZ[shop]}`, { ifMatch: biz.version, body });
    step('catalog', `${shopName(shop)} profile updated:${needsCover ? ' cover photo' : ''}${needsContact ? ` contact ${PROFILES[shop].contact.email}` : ''}`);
  }
}

// ------------------------------------------------------------------------------------------------ [engage]

async function ensureOffer(shop, spec) {
  const owner = await as(OWNER_OF[shop]);
  const base = `/v1/businesses/${BIZ[shop]}`;
  let offer = (await owner.listAll(`${base}/management/offers`)).find((o) => o.title.en === spec.title.en && o.status !== 'ENDED');
  if (offer && offer.status !== 'DRAFT') {
    step('engage', `${shopName(shop)} offer "${offer.title.en}" already present (${offer.status})`);
    return offer.id;
  }
  if (!offer) offer = (await owner.ok('POST', `${base}/offers`, { body: spec })).data;
  const published = (await owner.ok('POST', `${base}/offers/${offer.id}/publish`, { body: {} })).data;
  step('engage', `${shopName(shop)} offer "${spec.title.en}" published (${published.status ?? 'PUBLISHED'}, ${uae(spec.startsAt)} → ${uae(spec.endsAt)})`);
  return offer.id;
}

async function ensureOffers(VAR) {
  const now = Date.now();
  const common = { minimumSpendMinor: 0, audience: 'ALL', stackable: false };
  const honey = await ensureOffer('pp', {
    title: { en: 'Golden honey: 10% off — demo', ar: 'العسل الذهبي: خصم 10٪ — تجريبي' },
    kind: 'PERCENT',
    rules: { eligibleVariantIds: [VAR.honey], percentBps: 1000, perCustomerLimit: 2, maxRedemptions: 50, ...common },
    startsAt: iso(now - 5 * 60_000),
    endsAt: UAE_END_JAN,
  });
  const scheduled = await ensureOffer('pp', {
    title: { en: 'New year date boxes: 15% off — demo', ar: 'علب التمر للعام الجديد: خصم 15٪ — تجريبي' },
    kind: 'PERCENT',
    rules: { eligibleVariantIds: [VAR.khalas500, VAR.khalas1kg], percentBps: 1500, perCustomerLimit: 1, maxRedemptions: 40, ...common },
    startsAt: '2027-01-01T00:00:00+04:00',
    endsAt: UAE_END_JAN,
  });
  const bogo = await ensureOffer('dc', {
    title: { en: 'Buy 2 baskets, get 1 free — demo', ar: 'اشترِ سلتين واحصل على الثالثة مجانًا — تجريبي' },
    kind: 'BOGO',
    rules: { eligibleVariantIds: [VAR.basket], buyQuantity: 2, freeQuantity: 1, perCustomerLimit: 1, maxRedemptions: 30, ...common },
    startsAt: iso(now - 5 * 60_000),
    endsAt: UAE_END_JAN,
  });
  return { honey, scheduled, bogo };
}

async function ensurePost(shop, spec, mediaOf) {
  const owner = await as(OWNER_OF[shop]);
  const base = `/v1/businesses/${BIZ[shop]}`;
  let post = (await owner.listAll(`${base}/management/posts`)).find((p) => p.title.en === spec.title.en && p.status !== 'UNPUBLISHED' && p.status !== 'EXPIRED');
  if (post && post.status !== 'DRAFT') {
    step('engage', `${shopName(shop)} ${post.kind} post "${post.title.en}" already present (${post.status})`);
    return post.id;
  }
  if (!post) {
    const mediaId = mediaOf ? await mediaOf(owner) : undefined;
    post = (
      await owner.ok('POST', `${base}/posts`, {
        body: { ...spec, ...(mediaId ? { mediaId } : {}), branchId: BRANCH[shop], startsAt: iso(Date.now() - 3600_000), endsAt: UAE_END_JAN },
      })
    ).data;
  }
  const live = (await owner.ok('POST', `${base}/posts/${post.id}/publish`, { body: {} })).data;
  step('engage', `${shopName(shop)} ${spec.kind} post "${spec.title.en}" published (${live.status})`);
  return post.id;
}

async function ensurePosts(PROD, OFFER) {
  const media = (shop, file, alt) => (owner) => demoMedia(owner, BIZ[shop], file, alt);
  const POST = {};
  POST.ppNews = await ensurePost(
    'pp',
    {
      kind: 'ANNOUNCEMENT',
      title: { en: 'Fresh Khalas dates at the stall today — demo', ar: 'تمر خلاص طازج في الركن اليوم — تجريبي' },
      body: { en: 'Harvest packs until sunset at the collection point. Synthetic demo post.', ar: 'علب الحصاد متوفرة حتى الغروب في نقطة الاستلام. منشور تجريبي.' },
      productId: PROD.khalas,
    },
    media('pp', 'date-palm-clusters.jpg', 'Clusters of orange dates on a palm'),
  );
  POST.ppVideo = await ensurePost(
    'pp',
    {
      kind: 'VIDEO',
      title: { en: 'A morning at the Liwa stalls — demo', ar: 'صباح في أركان ليوا — تجريبي' },
      body: { en: 'Dunes, dates, coffee, baskets and clay pots in 18 seconds. Synthetic demo video made from public-domain photos.' },
    },
    media('pp', 'liwa-market-reel.mp4', 'Slow pans over dunes, dates, coffee, a basket and clay pots'),
  );
  POST.dcOffer = await ensurePost(
    'dc',
    {
      kind: 'LIVE_OFFER',
      title: { en: 'Basket offer at the stall — demo', ar: 'عرض السلال في الركن — تجريبي' },
      body: { en: 'Buy two palm-leaf baskets and take a third one free. Synthetic demo offer.' },
      offerId: OFFER.bogo,
    },
    media('dc', 'basket-conical.jpg', 'A woven conical basket of natural fibres'),
  );
  POST.orProduct = await ensurePost(
    'or',
    {
      kind: 'PRODUCT',
      title: { en: 'Cardamom coffee roasting at 4 pm — demo', ar: 'تحميص قهوة الهيل الساعة 4 عصرًا — تجريبي' },
      body: { en: 'Smell the roast and taste a cup at the stall. Synthetic demo post.' },
      productId: PROD.cardamom,
    },
    media('or', 'coffee-roasting-pot.jpg', 'Coffee beans roasting in a metal pot'),
  );
  POST.hwNews = await ensurePost(
    'hw',
    {
      kind: 'ANNOUNCEMENT',
      title: { en: 'Desert sunset prints are back — demo', ar: 'عادت مطبوعات غروب الصحراء — تجريبي' },
      body: { en: 'New heritage prints this week, framed or rolled. Synthetic demo post.' },
    },
    media('hw', 'camel-dunes.jpg', 'A camel silhouette in the dunes at sunset'),
  );
  return POST;
}

async function ensureEvents() {
  const events = [
    {
      shop: 'or',
      body: {
        branchId: BRANCH.or,
        title: { en: 'Coffee roasting demo — demo', ar: 'عرض تحميص القهوة — تجريبي' },
        description: { en: 'Watch a small-batch roast and taste the result. Synthetic demo event.', ar: 'شاهد تحميص دفعة صغيرة وتذوق النتيجة. فعالية تجريبية.' },
        startsAt: '2026-12-26T16:00:00+04:00',
        endsAt: '2026-12-26T17:30:00+04:00',
        priceMinor: 0,
        status: 'PUBLISHED',
      },
    },
    {
      shop: 'hw',
      body: {
        branchId: BRANCH.hw,
        title: { en: 'Family pottery workshop — demo', ar: 'ورشة فخار للعائلة — تجريبي' },
        description: { en: 'Shape a small clay pot with the workshop team. Materials included. Synthetic demo event.', ar: 'اصنع إناءً فخاريًا صغيرًا مع فريق الورشة. المواد مشمولة. فعالية تجريبية.' },
        startsAt: '2026-12-27T10:00:00+04:00',
        endsAt: '2026-12-27T12:00:00+04:00',
        priceMinor: 5000,
        status: 'PUBLISHED',
      },
    },
  ];
  for (const e of events) {
    const owner = await as(OWNER_OF[e.shop]);
    const base = `/v1/businesses/${BIZ[e.shop]}`;
    const existing = (await owner.listAll(`${base}/management/events`)).find((x) => x.title.en === e.body.title.en && x.status !== 'CANCELLED');
    if (existing) {
      step('engage', `${shopName(e.shop)} event "${existing.title.en}" already present (${existing.status})`);
      continue;
    }
    const created = (await owner.ok('POST', `${base}/events`, { body: e.body })).data;
    step('engage', `${shopName(e.shop)} event "${created.title.en}" ${created.status}: ${uae(e.body.startsAt)}${e.body.priceMinor ? `, ${aed(e.body.priceMinor)}` : ', free'}`);
  }
  const operator = await as('operator');
  const regional = {
    businessId: BIZ.pp,
    title: { en: 'Return to Liwa: winter weekend market — demo', ar: 'العودة إلى ليوا: سوق نهاية الأسبوع الشتوي — تجريبي' },
    description: {
      en: 'Local makers return for a weekend market with dates, coffee, crafts and pottery. Al Hamra Dates hosts the honey corner (see its offer). Synthetic demo event; not a real booking.',
      ar: 'يعود الصناع المحليون في سوق نهاية الأسبوع مع التمر والقهوة والحرف والفخار. يستضيف تمور الحمراء ركن العسل (انظر عرضه). فعالية تجريبية؛ لا يوجد حجز حقيقي.',
    },
    startsAt: '2026-12-26T16:00:00+04:00',
    endsAt: '2026-12-27T22:00:00+04:00',
    publicAddress: 'Demo location, illustrative Liwa test area',
    coordinates: { latitude: 23.113, longitude: 53.785 },
    status: 'PUBLISHED',
  };
  const admin = `/v1/admin/regions/${REGION}/events`;
  const existing = (await operator.listAll(admin)).find((x) => x.title.en === regional.title.en && x.status !== 'CANCELLED');
  if (existing) {
    step('engage', `regional event "${existing.title.en}" already present (${existing.status})`);
    return;
  }
  const created = (await operator.ok('POST', admin, { body: regional })).data;
  step('engage', `regional event "${created.title.en}" ${created.status}: ${uae(regional.startsAt)} → ${uae(regional.endsAt)}, featuring ${shopName('pp')}`);
}

async function publicChallenges(anon) {
  return anon.listAll(`/v1/challenges?regionId=${REGION}`);
}

async function ensureVisitChallenge(anon) {
  const title = { en: 'Say hello to two stalls — demo', ar: 'سلّم على ركنين — تجريبي' };
  const live = (await publicChallenges(anon)).find((c) => c.title.en === title.en);
  if (live) {
    step('engage', `VISIT challenge "${live.title.en}" already present (${live.status})`);
    return live.id;
  }
  const operator = await as('operator');
  // No list of regional drafts: a FIXED Idempotency-Key replays an earlier draft (24 h) instead of making a second one.
  const draft = (
    await operator.ok('POST', `/v1/admin/regions/${REGION}/challenges`, {
      idempotent: 'demo-story-visit-challenge-v1',
      body: {
        programId: PROGRAM,
        title,
        rules: {
          eligibleStampKinds: ['VISIT'],
          eligibleBusinessIds: [BIZ.pp, BIZ.dc, BIZ.or, BIZ.hw],
          minimumDistinctBusinesses: 2,
          targetCount: 2,
          allowedAssurance: ASSURANCE,
          allowHistoricalStamps: false,
          repeatable: false,
          ruleVersion: 1,
        },
        startsAt: '2026-12-14T20:00:00Z',
        endsAt: UAE_END_JAN,
      },
    })
  ).data;
  const published = (await operator.ok('POST', `/v1/admin/regions/${REGION}/challenges/${draft.id}/publish`, { body: {} })).data;
  step('engage', `VISIT challenge "${title.en}" ${published.status} (2 check-ins at 2 different stalls, until ${uae(UAE_END_JAN)})`);
  return published.id;
}

async function ensureReward(shop, spec) {
  const owner = await as(OWNER_OF[shop]);
  const base = `/v1/businesses/${BIZ[shop]}`;
  let reward = (await owner.listAll(`${base}/management/rewards`)).find((r) => r.title.en === spec.title.en && r.status !== 'ENDED');
  if (reward && reward.status !== 'DRAFT') {
    step('engage', `${shopName(shop)} reward "${reward.title.en}" already present (${reward.status}, ${reward.issuedCount ?? '?'}/${reward.quantityCap} issued)`);
    return reward;
  }
  if (!reward) reward = (await owner.ok('POST', `${base}/rewards`, { body: spec })).data;
  const active = (await owner.ok('POST', `${base}/rewards/${reward.id}/activate`, { body: {} })).data;
  step('engage', `${shopName(shop)} reward "${spec.title.en}" ${active.status} (${spec.kind}, ${spec.quantityCap} available)`);
  return active;
}

async function ensurePalmPantryReward(mainChallengeId) {
  return ensureReward('pp', {
    challengeId: mainChallengeId,
    title: { en: 'Date-farm tasting for two — demo', ar: 'تذوق في مزرعة التمر لشخصين — تجريبي' },
    kind: 'EXPERIENCE',
    terms: {
      redeemingBusinessIds: [BIZ.pp],
      redemptionInstructions: 'Show this reward at the Al Hamra Dates stall to book a tasting slot. Demonstration only.',
    },
    quantityCap: 30,
    fundingReference: 'SIMULATED-MERCHANT-COMMITMENT-PP-001',
    validUntil: UAE_END_FEB,
  });
}

async function ensureFollowsAndConsents() {
  const plan = [
    { who: 'visitor', follows: ['pp', 'or'], merchantOptIns: ['pp'], regionOptIn: true },
    { who: 'visitor2', follows: ['pp', 'hw'], merchantOptIns: ['pp'], regionOptIn: false },
  ];
  for (const p of plan) {
    const a = await as(p.who);
    const followed = new Set((await a.listAll('/v1/me/follows')).map((f) => f.id));
    for (const shop of p.follows) {
      if (followed.has(BIZ[shop])) {
        step('engage', `${p.who} already follows ${shopName(shop)}`);
        continue;
      }
      await a.ok('PUT', `/v1/me/follows/${BIZ[shop]}`);
      step('engage', `${p.who} follows ${shopName(shop)}`);
    }
    const consents = await a.listAll('/v1/me/consents');
    const has = (q) => consents.some((c) => c.granted && c.channel === 'IN_APP' && c.purpose === q.purpose && (c.businessId ?? null) === (q.businessId ?? null) && (c.regionId ?? null) === (q.regionId ?? null));
    const wanted = [
      ...p.merchantOptIns.map((shop) => ({ purpose: 'MERCHANT_MARKETING', businessId: BIZ[shop], label: `${shopName(shop)} news in the app` })),
      ...(p.regionOptIn ? [{ purpose: 'REGION_MARKETING', regionId: REGION, label: 'Al Dhafra community news in the app' }] : []),
    ];
    for (const q of wanted) {
      if (has(q)) {
        step('engage', `${p.who} opt-in already present: ${q.label}`);
        continue;
      }
      await a.ok('PUT', '/v1/me/consents', {
        body: {
          ...(q.businessId ? { businessId: q.businessId } : { regionId: q.regionId }),
          channel: 'IN_APP',
          purpose: q.purpose,
          granted: true,
          policyVersion: '2026-12-01',
          source: 'demo-story',
        },
      });
      step('engage', `${p.who} opted in: ${q.label}`);
    }
  }
}

async function ensureNewsletters() {
  const owner1 = await as('owner1');
  const merchant = { channel: 'IN_APP', subject: 'Khalas harvest is in — demo', body: 'New harvest packs at the stall this week, and 10% off golden honey. Synthetic demo message.', audience: 'CONSENTED_FOLLOWERS' };
  const base = `/v1/businesses/${BIZ.pp}`;
  let n = (await owner1.listAll(`${base}/management/newsletters`)).find((x) => x.subject === merchant.subject && x.status !== 'CANCELLED');
  if (n && n.status !== 'DRAFT') {
    step('engage', `${shopName('pp')} newsletter "${n.subject}" already present (${n.status}, ${n.eligibleRecipientCount} recipients)`);
  } else {
    if (!n) n = (await owner1.ok('POST', `${base}/newsletters`, { body: merchant })).data;
    const sent = (await owner1.ok('POST', `${base}/newsletters/${n.id}/send`, { body: {} })).data;
    step('engage', `${shopName('pp')} newsletter "${merchant.subject}" sent (${sent.status}, ${sent.eligibleRecipientCount} consented followers)`);
  }
  const operator = await as('operator');
  const regional = {
    channel: 'IN_APP',
    subject: 'Winter Liwa Box opens soon — demo',
    body: 'A smaller winter box with dates, coffee and heritage gifts opens in January. Synthetic demo message.',
    audience: 'CONSENTED_ALL',
    sendAt: '2027-01-05T09:00:00+04:00',
  };
  const admin = `/v1/admin/regions/${REGION}/newsletters`;
  let r = (await operator.listAll(admin)).find((x) => x.subject === regional.subject && x.status !== 'CANCELLED');
  if (r && r.status !== 'DRAFT') {
    step('engage', `regional newsletter "${r.subject}" already present (${r.status}${r.sendAt ? `, ${uae(r.sendAt)}` : ''})`);
    return;
  }
  if (!r) r = (await operator.ok('POST', admin, { body: regional })).data;
  const scheduled = (await operator.ok('POST', `${admin}/${r.id}/send`, { body: {} })).data;
  step('engage', `regional newsletter "${regional.subject}" ${scheduled.status} for ${uae(regional.sendAt)}`);
}

// ------------------------------------------------------------------------------------------------ [money] sales

/** Stall sale: seller opens a checkout; the buyer (if any) scans and claims; then cash/terminal or the buyer pays. */
async function stallSale({ seller, businessId, branchId, pairs, buyer, method, terminalReference }) {
  const lines = pairs.map(([variantId, quantity]) => ({ variantId, quantity }));
  const draft = (await seller.ok('POST', `/v1/businesses/${businessId}/checkouts`, { body: { branchId, lines } })).data;
  const opened = (await seller.ok('POST', `/v1/businesses/${businessId}/checkouts/${draft.id}/open`, { ifMatch: draft.version })).data;
  let checkout = opened.checkout;
  if (buyer) {
    // The QR token is a credential: used for the scan + claim only, never printed.
    const token = encodeURIComponent(opened.checkoutUrl.slice(opened.checkoutUrl.indexOf('#') + 1));
    const preview = (await buyer.ok('GET', `/v1/checkout-links/${token}`)).data;
    checkout = (
      await buyer.ok('POST', `/v1/checkout-links/${token}/claim`, {
        body: { acceptedVersion: preview.checkout?.version ?? preview.version, confirmedMerchantAndTotal: true },
      })
    ).data;
  }
  if (method === 'CASH' || method === 'EXTERNAL_CARD') {
    const paid = (
      await seller.ok('POST', `/v1/businesses/${businessId}/checkouts/${checkout.id}/confirm-manual-payment`, {
        body: {
          method,
          ...(method === 'CASH' ? { tenderedMinor: checkout.money.totalMinor } : { terminalReference }),
          handoverConfirmed: true,
          acceptedVersion: checkout.version,
        },
      })
    ).data;
    return paid.checkout.orderIds[0];
  }
  const attempt = (await buyer.ok('POST', `/v1/checkouts/${checkout.id}/payment-attempts`, { body: { method, acceptedVersion: checkout.version } })).data;
  if (method === 'PROVIDER_CARD') {
    await buyer.ok('POST', `/v1/demo/payment-simulator/attempts/${attempt.id}/complete`, { body: { outcome: 'SUCCEEDED' } });
  }
  const paid = await until(`checkout ${checkout.id} to be PAID`, async () => {
    const c = (await buyer.ok('GET', `/v1/checkouts/${checkout.id}`)).data;
    return c.status === 'PAID' && c.orderIds?.length ? c : null;
  });
  return paid.orderIds[0];
}

async function advanceOrder(actor, businessId, orderId, toStatus, evidence) {
  const cur = (await actor.ok('GET', `/v1/orders/${orderId}`)).data;
  return (
    await actor.ok('POST', `/v1/businesses/${businessId}/orders/${orderId}/fulfillment`, {
      ifMatch: cur.version,
      body: { toStatus, ...(evidence ? { evidence } : {}) },
    })
  ).data;
}

async function findMyOrder(buyer, { businessId, channel, pairs }) {
  const wanted = sigPairs(pairs);
  return (await buyer.listAll('/v1/me/orders')).find(
    (o) => o.businessId === businessId && o.channel === channel && o.status !== 'CANCELLED' && sigOf(o.lines) === wanted,
  );
}

/** A buyer's in-store order with exactly these lines at this shop (the marker); created when missing, then completed. */
async function ensureSale({ label, buyerName, sellerName, shop, pairs, method, complete = true }) {
  const buyer = await as(buyerName);
  const seller = await as(sellerName);
  const businessId = BIZ[shop];
  let order = await findMyOrder(buyer, { businessId, channel: 'IN_STORE', pairs });
  if (order) {
    step('money', `${label}: already present (${order.reference}, ${order.status}, ${order.financialStatus})`);
  } else {
    const orderId = await stallSale({ seller, businessId, branchId: BRANCH[shop], pairs, buyer, method });
    order = (await buyer.ok('GET', `/v1/orders/${orderId}`)).data;
    step('money', `${label}: ${order.reference} paid by ${method} (${aed(order.money.totalMinor)}, ${order.assurance})`);
  }
  if (complete && order.status !== 'COMPLETED') {
    await advanceOrder(seller, businessId, order.id, 'COMPLETED', 'Demo: handed over at the stall');
    order = (await buyer.ok('GET', `/v1/orders/${order.id}`)).data;
    step('money', `  ${order.reference} handed over (COMPLETED)`);
  }
  return order;
}

async function ensureReview(buyerName, order, rating, body, label) {
  const buyer = await as(buyerName);
  const fresh = (await buyer.ok('GET', `/v1/orders/${order.id}`)).data;
  if (fresh.reviewId) {
    step('money', `${label}: review already present`);
    return fresh.reviewId;
  }
  const r = await buyer.call('POST', `/v1/orders/${order.id}/reviews`, { body: { rating, body } });
  if (r.status === 409) {
    const again = (await buyer.ok('GET', `/v1/orders/${order.id}`)).data;
    step('money', `${label}: review already present`);
    return again.reviewId;
  }
  if (r.status < 200 || r.status > 299) throw new Error(`${buyerName}: POST /v1/orders/${order.id}/reviews → ${r.status} ${JSON.stringify(r.body)}`);
  step('money', `${label}: ${rating}★ review posted`);
  return r.body.data.id;
}

async function ensureReply(shop, reviewId, body) {
  const owner = await as(OWNER_OF[shop]);
  // The public list carries the reply text (the merchant review inbox is newer and not on every server yet).
  const review = (await owner.listAll(`/v1/businesses/${BIZ[shop]}/reviews`)).find((x) => x.id === reviewId);
  if (review?.reply) {
    step('money', `  ${shopName(shop)} reply already present`);
    return;
  }
  await owner.ok('POST', `/v1/businesses/${BIZ[shop]}/reviews/${reviewId}/reply`, { body: { body } });
  step('money', `  ${shopName(shop)} replied to the review`);
}

/**
 * A merchant refund on one order, once: `pick(order)` builds the lines from the merchant view (refundableMinor).
 * finish: 'PROVIDER' completes it in the payment simulator; otherwise it is left as the API leaves it.
 */
async function ensureRefund({ shop, ownerName, orderId, pick, reason, restockPolicy, finish, label }) {
  const owner = await as(ownerName ?? OWNER_OF[shop]);
  const businessId = BIZ[shop];
  let order = (await owner.ok('GET', `/v1/orders/${orderId}`)).data;
  let refundId;
  if (order.financialStatus === 'PAID') {
    const refund = (await owner.ok('POST', `/v1/businesses/${businessId}/orders/${orderId}/refunds`, { body: { lines: pick(order), reason, restockPolicy } })).data;
    refundId = refund.id;
    step('money', `${label}: refund of ${aed(refund.amountMinor)} (${refund.status})`);
  } else if (order.financialStatus === 'REFUND_PENDING' && finish === 'PROVIDER') {
    const receipt = (await owner.ok('GET', `/v1/orders/${orderId}/receipt`)).data;
    refundId = receipt.refunds.find((r) => !['SUCCEEDED', 'FAILED', 'CANCELLED', 'REJECTED'].includes(r.status))?.refundId;
    step('money', `${label}: open refund found — completing it`);
  } else {
    step('money', `${label}: refund already present (${order.financialStatus})`);
    return order;
  }
  if (finish === 'PROVIDER' && refundId) {
    await owner.ok('POST', `/v1/demo/payment-simulator/refunds/${refundId}/complete`, { body: { outcome: 'SUCCEEDED' } });
  }
  order = await until(`${label} refund to settle`, async () => {
    const o = (await owner.ok('GET', `/v1/orders/${orderId}`)).data;
    return finish === 'NONE' || o.financialStatus !== 'REFUND_PENDING' ? o : null;
  });
  step('money', `  ${order.reference} is now ${order.financialStatus}`);
  return order;
}

const lineOf = (order, variantId) => {
  const l = order.lines.find((x) => x.variantId === variantId);
  if (!l) throw new Error(`order ${order.reference} has no line for variant ${variantId}`);
  return l;
};
/** Merchant views carry refundableMinor per line; older servers only the paid allocation (same before any refund). */
const refundable = (line) => line.refundableMinor ?? line.paidAllocationMinor ?? 0;
const unitRefund = (line, qty) => Math.floor((refundable(line) * qty) / line.quantity);

async function stampOf(buyerName, orderId, { timeoutMs = 20_000, status } = {}) {
  const buyer = await as(buyerName);
  return until(
    `the passport stamp of order ${orderId}${status ? ` (${status})` : ''}`,
    async () => {
      const r = await buyer.call('GET', `/v1/me/passport?programId=${PROGRAM}`);
      if (r.status !== 200) return null;
      const s = r.body.data.stamps.find((x) => x.orderId === orderId);
      return s && (!status || s.status === status) ? s : null;
    },
    { timeoutMs },
  );
}

/** Moreeb Weaves' own two-purchase challenge, open for a few minutes only, with a single-use reward: ENDED + 0 left. */
async function ensureEndedChallenge() {
  const owner2 = await as('owner2');
  const base = `/v1/businesses/${BIZ.dc}`;
  const title = { en: 'Weaving week: two purchases — demo', ar: 'أسبوع النسج: عمليتا شراء — تجريبي' };
  const rewardTitle = { en: 'Weaving taster session — demo', ar: 'جلسة تجربة النسج — تجريبي' };
  let c = (await owner2.listAll(`${base}/challenges`)).find((x) => x.title.en === title.en);
  if (c && c.status !== 'DRAFT') {
    const ended = c.status === 'ENDED' || Date.parse(c.endsAt) <= Date.now();
    step('money', `${shopName('dc')} challenge "${c.title.en}" already present (${ended ? 'ENDED' : `${c.status} until ${uae(c.endsAt)}`})`);
    return { id: c.id, title: title.en, endsAt: c.endsAt, rewardTitle: rewardTitle.en };
  }
  if (!c) {
    const now = Date.now();
    c = (
      await owner2.ok('POST', `${base}/challenges`, {
        body: {
          programId: PROGRAM,
          title,
          rules: {
            eligibleStampKinds: ['PURCHASE'],
            eligibleBusinessIds: [BIZ.dc],
            minimumNetMerchandiseMinor: 1,
            targetCount: 2,
            allowedAssurance: ASSURANCE,
            allowHistoricalStamps: false,
            repeatable: false,
            ruleVersion: 1,
          },
          startsAt: iso(now - 60_000),
          endsAt: iso(now + 6 * 60_000),
        },
      })
    ).data;
  }
  await ensureReward('dc', {
    challengeId: c.id,
    title: rewardTitle,
    kind: 'EXPERIENCE',
    terms: { redeemingBusinessIds: [BIZ.dc], redemptionInstructions: 'One free palm-weaving taster at the Moreeb Weaves stall. Demonstration only.' },
    quantityCap: 1,
    fundingReference: 'SIMULATED-MERCHANT-COMMITMENT-DC-001',
    validUntil: UAE_END_FEB,
  });
  const published = (await owner2.ok('POST', `${base}/challenges/${c.id}/publish`, { body: {} })).data;
  step('money', `${shopName('dc')} challenge "${title.en}" ${published.status} until ${uae(published.endsAt)} (then ENDED by the job)`);
  return { id: c.id, title: title.en, endsAt: published.endsAt, rewardTitle: rewardTitle.en };
}

async function ensureVisitorStory(VAR) {
  // V1 — cash at Al Hamra Dates (cashier), 5★ with the owner's reply.
  const v1 = await ensureSale({ label: 'visitor V1 cash sale at Al Hamra Dates', buyerName: 'visitor', sellerName: 'cashier', shop: 'pp', pairs: [[VAR.khalas500, 1], [VAR.honey, 1]], method: 'CASH' });
  const r1 = await ensureReview('visitor', v1, 5, 'Soft Khalas dates and friendly service. (Demo review)', 'visitor V1 review');
  await ensureReply('pp', r1, 'Thank you for visiting our stall! (Demo reply)');

  // The short Moreeb Weaves challenge is opened right before visitor's two Moreeb Weaves purchases.
  const x = await ensureEndedChallenge();

  // V2 — card (simulated provider) at Moreeb Weaves, handed over; V4 — cash at Moreeb Weaves, left unreviewed.
  const v2 = await ensureSale({ label: 'visitor V2 card sale at Moreeb Weaves', buyerName: 'visitor', sellerName: 'owner2', shop: 'dc', pairs: [[VAR.basket, 2]], method: 'PROVIDER_CARD' });
  const v4 = await ensureSale({ label: 'visitor V4 cash sale at Moreeb Weaves (kept unreviewed)', buyerName: 'visitor', sellerName: 'owner2', shop: 'dc', pairs: [[VAR.basket, 1]], method: 'CASH' });

  // The challenge's single reward goes to visitor (2 Moreeb Weaves purchases) → 0 remaining.
  const visitor = await as('visitor');
  const hasGrant = async () => (await visitor.listAll('/v1/me/rewards')).find((g) => g.definition?.title?.en === x.rewardTitle);
  if (await hasGrant()) step('money', `visitor already holds "${x.rewardTitle}" (the only one: 0 remaining)`);
  else if (Date.parse(x.endsAt) > Date.now()) {
    await until(`"${x.rewardTitle}" to be granted to visitor`, hasGrant, { timeoutMs: 30_000, everyMs: 1000 });
    step('money', `visitor completed "${x.title}": "${x.rewardTitle}" granted (the only one: 0 remaining)`);
  } else step('money', `"${x.rewardTitle}" was not granted to visitor before the challenge ended (re-run after demo:reset to restore)`);

  // V2 partial refund (one basket), 2★ review on the refunded order with a reply, the shop's report, a support case.
  await ensureRefund({
    shop: 'dc', orderId: v2.id, finish: 'PROVIDER', label: 'visitor V2 partial refund', restockPolicy: 'NONE',
    reason: 'Demo: one basket handle came loose',
    pick: (o) => {
      const l = lineOf(o, VAR.basket);
      return [{ orderLineId: l.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: unitRefund(l, 1) }];
    },
  });
  const r2 = await ensureReview('visitor', v2, 2, 'One basket handle came loose on the first day. The refund was quick. (Demo review)', 'visitor V2 review on a refunded order');
  await ensureReply('dc', r2, 'Sorry about the handle. We refunded that basket and checked the rest of the batch. (Demo reply)');
  await ensureReport('owner2', 'REVIEW', r2, 'Demo report from the shop: we think this review is unfair.', `${shopName('dc')} report on visitor's 2★ review`);
  await ensureSupportCase(v2);

  // V3 — demo wallet at Al Hamra Dates, handed over, then fully refunded → the stamp is REVERSED.
  const v3 = await ensureSale({ label: 'visitor V3 wallet sale at Al Hamra Dates', buyerName: 'visitor', sellerName: 'cashier', shop: 'pp', pairs: [[VAR.honey, 2]], method: 'DEMO_WALLET' });
  await ensureRefund({
    shop: 'pp', orderId: v3.id, finish: 'WALLET', label: 'visitor V3 full refund', restockPolicy: 'RESTOCK',
    reason: 'Demo: the visitor changed their mind before leaving',
    pick: (o) => o.lines.map((l) => ({ orderLineId: l.id, kind: 'MERCHANDISE', quantity: l.quantity, amountMinor: refundable(l) })),
  });
  const reversed = await stampOf('visitor', v3.id, { status: 'REVERSED' });
  step('money', `  visitor's stamp for ${v3.reference} is ${reversed.status}`);
  return { v1, v2, v3, v4, x };
}

async function ensureReport(reporterName, resourceType, resourceId, reason, label) {
  const operator = await as('operator');
  const open = (await operator.listAll(`/v1/admin/regions/${REGION}/moderation`)).find((r) => r.resourceType === resourceType && r.resourceId === resourceId);
  if (open) {
    step('money', `${label}: already present (${open.status})`);
    return;
  }
  const reporter = await as(reporterName);
  await reporter.ok('POST', '/v1/reports', { body: { resourceType, resourceId, reason } });
  step('money', `${label}: filed (OPEN in admin moderation)`);
}

async function ensureSupportCase(order) {
  const operator = await as('operator');
  const existing = (await operator.listAll(`/v1/admin/regions/${REGION}/support-cases`)).find((c) => c.orderId === order.id);
  if (existing) {
    step('money', `visitor's support case on ${order.reference} already present (${existing.status})`);
    return;
  }
  const visitor = await as('visitor');
  await visitor.ok('POST', '/v1/support-cases', { body: { orderId: order.id, kind: 'ORDER_QUESTION', description: 'Demo: when will the refund for the basket reach my card?' } });
  step('money', `visitor opened a support case on ${order.reference}`);
}

async function ensureVisitor3Story(VAR) {
  await ensureSale({ label: 'visitor3 cash sale at Al Hamra Dates', buyerName: 'visitor3', sellerName: 'cashier', shop: 'pp', pairs: [[VAR.khalas500, 1], [VAR.honey, 1]], method: 'CASH' });
  await ensureSale({ label: 'visitor3 cash sale at Moreeb Weaves', buyerName: 'visitor3', sellerName: 'owner2', shop: 'dc', pairs: [[VAR.basket, 1]], method: 'CASH' });
}

async function ensureVisitor2Story(VAR, POST) {
  // S15 — cash at Al Hamra Dates, 4★ left unreplied, a cash refund left REQUESTED for the merchant to finish live.
  const s15 = await ensureSale({ label: 'visitor2 cash sale at Al Hamra Dates', buyerName: 'visitor2', sellerName: 'cashier', shop: 'pp', pairs: [[VAR.khalas500, 2]], method: 'CASH' });
  await ensureReview('visitor2', s15, 4, 'Great dates; the honey sold out early. (Demo review)', 'visitor2 review at Al Hamra Dates (left unreplied)');
  await ensureRefund({
    shop: 'pp', orderId: s15.id, finish: 'NONE', label: 'visitor2 cash refund (left REQUESTED)', restockPolicy: 'RESTOCK',
    reason: 'Demo: one box was squashed; cash to be returned at the stall',
    pick: (o) => {
      const l = lineOf(o, VAR.khalas500);
      return [{ orderLineId: l.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: unitRefund(l, 1) }];
    },
  });

  // S17 — cash at Mezaira Pottery, 4★.
  const s17 = await ensureSale({ label: 'visitor2 cash sale at Mezaira Pottery', buyerName: 'visitor2', sellerName: 'owner4', shop: 'hw', pairs: [[VAR.incense, 1]], method: 'CASH' });
  await ensureReview('visitor2', s17, 4, 'Lovely carved burner, well wrapped for travel. (Demo review)', 'visitor2 review at Mezaira Pottery');

  // S18 — online pickup at Al Hamra Dates, paid by card, left READY for the Counter › Pickups handover.
  const visitor2 = await as('visitor2');
  const owner1 = await as('owner1');
  const pickupPairs = [[VAR.honey, 1]];
  let pickup = await findMyOrder(visitor2, { businessId: BIZ.pp, channel: 'ONLINE', pairs: pickupPairs });
  if (pickup) step('money', `visitor2 online pickup order already present (${pickup.reference}, ${pickup.status})`);
  else {
    const intent = (
      await visitor2.ok('POST', '/v1/orders', {
        body: { businessId: BIZ.pp, branchId: BRANCH.pp, lines: pickupPairs.map(([variantId, quantity]) => ({ variantId, quantity })), fulfillment: { mode: 'PICKUP' } },
      })
    ).data;
    const attempt = (await visitor2.ok('POST', `/v1/checkouts/${intent.checkout.id}/payment-attempts`, { body: { method: 'PROVIDER_CARD', acceptedVersion: intent.checkout.version } })).data;
    await visitor2.ok('POST', `/v1/demo/payment-simulator/attempts/${attempt.id}/complete`, { body: { outcome: 'SUCCEEDED' } });
    const paid = await until('the pickup checkout to be PAID', async () => {
      const c = (await visitor2.ok('GET', `/v1/checkouts/${intent.checkout.id}`)).data;
      return c.status === 'PAID' && c.orderIds?.length ? c : null;
    });
    pickup = (await visitor2.ok('GET', `/v1/orders/${paid.orderIds[0]}`)).data;
    step('money', `visitor2 online pickup order ${pickup.reference} paid by card (${aed(pickup.money.totalMinor)})`);
  }
  for (const to of ['PREPARING', 'READY']) {
    const cur = (await owner1.ok('GET', `/v1/orders/${pickup.id}`)).data;
    const rank = { CONFIRMED: 0, PREPARING: 1, READY: 2, SHIPPED: 3, COMPLETED: 4, CANCELLED: 5 };
    if (rank[cur.status] >= rank[to]) continue;
    await advanceOrder(owner1, BIZ.pp, pickup.id, to);
    step('money', `  owner1 moved ${pickup.reference} to ${to}`);
  }

  // Wallet-paid in-store order left CONFIRMED with the handover pending.
  await ensureSale({ label: 'visitor2 wallet sale at Al Hamra Dates (handover pending)', buyerName: 'visitor2', sellerName: 'cashier', shop: 'pp', pairs: [[VAR.khalas500, 1]], method: 'DEMO_WALLET', complete: false });

  // A report on Moreeb Weaves' LIVE_OFFER post.
  await ensureReport('visitor2', 'POST', POST.dcOffer, 'Demo report: the basket price at the stall looks different from the post.', "visitor2 report on Moreeb Weaves' offer post");
  return { s15, s17, pickup };
}

// ------------------------------------------------------------------------------------------------ [money] Liwa Box

const pickKeys = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

/** Box campaign hygiene: UAE end dates, a purchase cutoff, friendlier pickup copy and up to 2 of each item. */
async function ensureBoxCampaignHygiene(anon) {
  const live = (await anon.listAll(`/v1/campaigns?regionId=${REGION}`)).find((c) => c.name.en === BOX_NAME);
  if (!live) throw new Error(`the Liwa Box campaign "${BOX_NAME}" is not published; run pnpm demo:content first`);
  if (sameInstant(live.endsAt, UAE_END_JAN) && live.rules.maximumPerSku >= 2) {
    step('money', `Liwa Box "${BOX_NAME}" hygiene already present (v${live.version}, ends ${uae(live.endsAt)}, up to ${live.rules.maximumPerSku} per item)`);
    return live;
  }
  const operator = await as('operator');
  const admin = `/v1/admin/regions/${REGION}/campaigns/${live.id}`;
  let managed = (await operator.ok('GET', admin)).data;
  if (managed.version === live.version) {
    const body = {
      name: pickKeys(managed.name, ['en', 'ar']),
      kind: managed.kind,
      priceMinor: managed.priceMinor,
      rules: { ...pickKeys(managed.rules, ['itemCount', 'minimumDistinctBusinesses', 'maximumDistinctBusinesses', 'maximumPerSku', 'maxBoxes', 'allowOtherPromotions']), maximumPerSku: 2 },
      fulfillmentPlan: {
        ...pickKeys(managed.fulfillmentPlan, ['mode', 'operatorName', 'customerInstructions', 'coverage', 'deliveryMinor', 'cutoffAt', 'isSimulated']),
        customerInstructions: FRIENDLY_PICKUP,
        cutoffAt: BOX_CUTOFF,
      },
      startsAt: managed.startsAt,
      endsAt: UAE_END_JAN,
      costPolicy: pickKeys(managed.costPolicy, ['packagingUpperBoundMinor', 'deliveryUpperBoundMinor', 'providerFeeUpperBoundMinor', 'otherCostUpperBoundMinor', 'reserveMinor']),
    };
    managed = (await operator.ok('PATCH', admin, { ifMatch: managed.version, body })).data;
    step('money', `Liwa Box "${BOX_NAME}": successor v${managed.version} drafted (ends ${uae(UAE_END_JAN)}, cutoff ${uae(BOX_CUTOFF)}, 2 per item, friendlier pickup copy)`);
  } else {
    step('money', `Liwa Box "${BOX_NAME}": successor v${managed.version} found unpublished — resuming`);
  }
  // Each owner re-accepts its own products for the successor (allocation carried over, up to 2 per box).
  for (const shop of ['pp', 'dc', 'or', 'hw']) {
    const owner = await as(OWNER_OF[shop]);
    const mine = (await owner.listAll(`/v1/businesses/${BIZ[shop]}/campaign-participations`)).find((p) => p.campaignId === live.id && p.campaignVersion === managed.version);
    if (!mine) throw new Error(`${shopName(shop)} has no participation in v${managed.version} of "${BOX_NAME}"`);
    if (mine.status === 'ACCEPTED') {
      step('money', `  ${shopName(shop)} already accepted v${managed.version}`);
      continue;
    }
    const detail = (await owner.ok('GET', `/v1/businesses/${BIZ[shop]}/campaign-participations/${mine.id}`)).data;
    const proposal = detail.participation.products?.length
      ? detail.participation.products
      : fx.campaign.eligibleProducts.filter((p) => p.businessId === BIZ[shop]).map((p) => ({ ...p, allocatedQuantity: 40 }));
    const products = proposal.map((p) => ({
      variantId: p.variantId,
      branchId: p.branchId,
      allocatedQuantity: p.allocatedQuantity,
      payoutPerUnitMinor: p.payoutPerUnitMinor,
      maxPerBox: 2,
    }));
    await owner.ok('POST', `/v1/businesses/${BIZ[shop]}/campaign-participations/${mine.id}/accept`, {
      body: { campaignVersion: detail.participation.campaignVersion, termsHash: detail.participation.termsHash, products },
    });
    step('money', `  ${shopName(shop)} accepted v${managed.version} (${products.length} products, up to 2 per box)`);
  }
  await operator.ok('POST', `${admin}/operators`, { body: { userId: fx.campaign.operatorUserId, permissions: ['fulfillment.read', 'fulfillment.operate'] } });
  const proof = (await operator.ok('POST', `${admin}/validate`, { body: {} })).data;
  if (!proof.valid) throw new Error(`Liwa Box v${managed.version} economics are not valid: ${JSON.stringify(proof)}`);
  const latest = (await operator.ok('GET', admin)).data;
  const published = (await operator.ok('POST', `${admin}/publish`, { body: {}, ifMatch: latest.version })).data;
  step('money', `Liwa Box "${BOX_NAME}" v${published.version} PUBLISHED (ends ${uae(published.endsAt)}, up to ${published.rules.maximumPerSku} per item)`);
  return (await anon.listAll(`/v1/campaigns?regionId=${REGION}`)).find((c) => c.name.en === BOX_NAME);
}

/** visitor2's box with exactly this content (the marker), brought to the wanted hub state. */
async function ensureBox({ label, pairs, delayedShop, campaign, hubTarget = 'COMPLETED' }) {
  const visitor2 = await as('visitor2');
  const operator = await as('operator');
  const wanted = sigPairs(pairs);
  const groups = new Map();
  for (const o of await visitor2.listAll('/v1/me/orders')) {
    if (o.channel !== 'BOX' || !o.orderGroupId) continue;
    groups.set(o.orderGroupId, [...(groups.get(o.orderGroupId) ?? []), o]);
  }
  let groupId = [...groups].find(([, children]) => sigOf(children.flatMap((c) => c.lines)) === wanted)?.[0];
  if (groupId) step('money', `${label}: already present (${groups.get(groupId).length} shops)`);
  else {
    const byVariant = new Map(campaign.eligibleProducts.map((p) => [p.variant.id, p]));
    const items = pairs.map(([variantId, quantity]) => {
      const p = byVariant.get(variantId);
      if (!p) throw new Error(`variant ${variantId} is not in "${campaign.name.en}" v${campaign.version}`);
      return { campaignProductId: p.campaignProductId, quantity };
    });
    const request = { campaignVersion: campaign.version, items, fulfillmentMode: 'HUB_PICKUP' };
    const quote = (await visitor2.ok('POST', `/v1/campaigns/${campaign.id}/quote`, { body: request })).data;
    const intent = (await visitor2.ok('POST', `/v1/campaigns/${campaign.id}/orders`, { body: { ...request, acceptedQuoteId: quote.quoteId } })).data;
    const attempt = (await visitor2.ok('POST', `/v1/checkouts/${intent.checkout.id}/payment-attempts`, { body: { method: 'PROVIDER_CARD', acceptedVersion: intent.checkout.version } })).data;
    await visitor2.ok('POST', `/v1/demo/payment-simulator/attempts/${attempt.id}/complete`, { body: { outcome: 'SUCCEEDED' } });
    const paid = await until(`${label} to be PAID`, async () => {
      const c = (await visitor2.ok('GET', `/v1/checkouts/${intent.checkout.id}`)).data;
      return c.status === 'PAID' && c.orderIds?.length ? c : null;
    });
    const first = (await visitor2.ok('GET', `/v1/orders/${paid.orderIds[0]}`)).data;
    groupId = first.orderGroupId;
    step('money', `${label}: paid by card (${aed(intent.checkout.money.totalMinor)}, ${paid.orderIds.length} shop orders)`);
  }
  // Merchants hand their part to the hub (READY), except a delayed shop.
  let group = (await operator.ok('GET', `/v1/order-groups/${groupId}`)).data;
  for (const child of group.orders) {
    const shop = Object.keys(OWNER_OF).find((s) => BIZ[s] === child.businessId);
    if (shop === delayedShop) {
      if (child.status === 'CONFIRMED') step('money', `  ${shopName(shop)} part left CONFIRMED (delayed: not yet at the hub)`);
      continue;
    }
    if (child.status !== 'CONFIRMED' && child.status !== 'PREPARING') continue;
    await advanceOrder(await as(OWNER_OF[shop]), child.businessId, child.id, 'READY');
    step('money', `  ${shopName(shop)} handed its part to the hub (READY)`);
  }
  group = (await operator.ok('GET', `/v1/order-groups/${groupId}`)).data;
  const hub = `/v1/admin/regions/${REGION}/order-groups/${groupId}/fulfillment`;
  const move = async (toStatus, extra, note) => {
    await operator.ok('POST', hub, { body: { toStatus, ...extra } });
    step('money', `  hub: ${group.reference} ${note}`);
    group = (await operator.ok('GET', `/v1/order-groups/${groupId}`)).data;
  };
  if (hubTarget === 'PREPARING') {
    // Packing has started but one shop has not delivered its part: the hub waits (no completion while delayed).
    if (group.fulfillment.status === 'PENDING') await move('PREPARING', {}, `PREPARING (waiting for ${shopName(delayedShop)})`);
    else step('money', `  hub state of ${group.reference} already ${group.fulfillment.status}`);
    return group;
  }
  if (group.fulfillment.status === 'PENDING' || group.fulfillment.status === 'PREPARING') await move('READY', {}, 'READY for pickup');
  if (group.fulfillment.status === 'READY') await move('COMPLETED', { evidence: 'Demo: collected at the community desk' }, 'collected (COMPLETED)');
  else step('money', `  hub state of ${group.reference} already ${group.fulfillment.status}`);
  return group;
}

async function ensureBoxes(campaign) {
  const boxA = await ensureBox({
    label: 'Liwa Box A (visitor2)',
    campaign,
    pairs: [[BOXV.datesPack, 2], [BOXV.honeyJar, 1], [BOXV.coaster, 2], [BOXV.soap, 1], [BOXV.roasted, 2], [BOXV.spice, 1], [BOXV.pottery, 1]],
  });
  // Settlements: one simulated release (Al Hamra Dates's part of Box A).
  const operator = await as('operator');
  const ppChild = boxA.orders.find((o) => o.businessId === BIZ.pp);
  const settlement = await until('the Box A settlements', async () => (await operator.listAll(`/v1/admin/regions/${REGION}/settlements`)).find((s) => s.orderId === ppChild.id));
  if (settlement.status === 'SIMULATED_PAID') step('money', `  ${shopName('pp')} settlement for Box A already released (SIMULATED_PAID)`);
  else {
    const ready = await until('the Al Hamra Dates settlement to be ELIGIBLE', async () => {
      const s = (await operator.listAll(`/v1/admin/regions/${REGION}/settlements`)).find((x) => x.orderId === ppChild.id);
      return s.status === 'ELIGIBLE' ? s : null;
    });
    const released = (await operator.ok('POST', `/v1/admin/regions/${REGION}/settlements/${ready.id}/simulate-release`, { body: {} })).data;
    step('money', `  ${shopName('pp')} settlement for Box A released (${released.status}, ${aed(released.amountMinor)}); the other shops stay ELIGIBLE`);
  }
  const orChildA = boxA.orders.find((o) => o.businessId === BIZ.or);
  await ensureReview('visitor2', orChildA, 5, 'The roasted coffee in my Liwa Box was excellent. (Demo review)', 'visitor2 review of the Liwa Gahwa part of Box A');

  const boxB = await ensureBox({
    label: 'Liwa Box B (visitor2, Mezaira Pottery delayed)',
    campaign,
    delayedShop: 'hw',
    hubTarget: 'PREPARING',
    pairs: [[BOXV.datesPack, 1], [BOXV.coffeePack, 2], [BOXV.bookmark, 2], [BOXV.syrup, 2], [BOXV.print, 2], [BOXV.pouch, 1]],
  });
  const orChildB = boxB.orders.find((o) => o.businessId === BIZ.or);
  await ensureRefund({
    shop: 'or', orderId: orChildB.id, finish: 'PROVIDER', label: 'Box B item refund (Liwa Gahwa)', restockPolicy: 'NONE',
    reason: 'Demo: one bottle of date syrup leaked in the box',
    pick: (o) => {
      const l = lineOf(o, BOXV.syrup);
      return [{ orderLineId: l.id, kind: 'MERCHANDISE', quantity: 1, amountMinor: unitRefund(l, 1) }];
    },
  });
  return { boxA, boxB };
}

// ------------------------------------------------------------------------------------------------ [money] history, winter box

/** Walk-in (no customer) terminal sales; demo-story-backdate.sql later spreads them over the last 7 days. */
async function ensureHistorySales(VAR) {
  const plan = {
    pp: { code: 'PP', lines: [[[VAR.khalas500, 1]], [[VAR.honey, 1], [VAR.khalas500, 1]], [[VAR.khalas500, 2]], [[VAR.honey, 2]]] },
    dc: { code: 'DC', lines: [[[VAR.basket, 1]], [[VAR.basket, 2]], [[VAR.basket, 1]], [[VAR.basket, 1]]] },
    or: { code: 'OR', lines: [[[VAR.cardamom, 1]], [[VAR.cardamom, 2]], [[VAR.cardamom, 1]], [[VAR.cardamom, 3]]] },
    hw: { code: 'HW', lines: [[[VAR.incense, 1]], [[VAR.attar, 1]], [[VAR.claypot, 1], [VAR.incense, 1]], [[VAR.claypot, 2]]] },
  };
  for (const [shop, p] of Object.entries(plan)) {
    const owner = await as(OWNER_OF[shop]);
    const storyVariants = new Set(p.lines.flat().map(([v]) => v));
    const existing = (await owner.listAll(`/v1/businesses/${BIZ[shop]}/orders`)).filter(
      (o) => o.channel === 'IN_STORE' && o.paymentMethod === 'EXTERNAL_CARD' && o.lines.every((l) => storyVariants.has(l.variantId)),
    );
    if (existing.length >= p.lines.length) {
      step('money', `${shopName(shop)} walk-in history sales already present (${existing.length})`);
      continue;
    }
    for (let k = existing.length + 1; k <= p.lines.length; k++) {
      await stallSale({ seller: owner, businessId: BIZ[shop], branchId: BRANCH[shop], pairs: p.lines[k - 1], method: 'EXTERNAL_CARD', terminalReference: `DEMO-STORY-HIST-${p.code}-${k}` });
    }
    step('money', `${shopName(shop)} walk-in history sales recorded (${p.lines.length}, terminal refs DEMO-STORY-HIST-${p.code}-1…${p.lines.length})`);
  }
}

/** Second BOX campaign: INVITING, 3 of 4 shops accepted, Moreeb Weaves still INVITED, operator assigned, not validated. */
async function ensureWinterCampaign(VAR) {
  const operator = await as('operator');
  const admin = `/v1/admin/regions/${REGION}/campaigns`;
  const name = { en: 'Winter Liwa Box — demo', ar: 'صندوق ليوا الشتوي — تجريبي' };
  let c = (await operator.listAll(admin)).find((x) => x.name.en === name.en && !['ENDED', 'CANCELLED'].includes(x.status));
  if (c && !['DRAFT', 'INVITING', 'READY'].includes(c.status)) {
    step('money', `campaign "${name.en}" already present (${c.status} v${c.version}; left as it is)`);
    return;
  }
  if (!c) {
    c = (
      await operator.ok('POST', admin, {
        body: {
          name,
          kind: 'BOX',
          priceMinor: 15000,
          rules: { itemCount: 10, minimumDistinctBusinesses: 3, maximumDistinctBusinesses: 4, maximumPerSku: 2, maxBoxes: 10, allowOtherPromotions: false },
          fulfillmentPlan: { ...fx.campaign.fulfillmentPlan, customerInstructions: FRIENDLY_PICKUP, cutoffAt: '2027-02-26T19:59:59Z' },
          startsAt: '2027-01-10T00:00:00+04:00',
          endsAt: UAE_END_FEB,
          costPolicy: fx.campaign.costPolicy,
        },
      })
    ).data;
    step('money', `campaign "${name.en}" created (${aed(15000)} for 10 items, sales window 10 Jan → ${uae(UAE_END_FEB)})`);
  } else {
    step('money', `campaign "${name.en}" already present (${c.status} v${c.version}) — checking participations`);
  }
  const base = `${admin}/${c.id}`;
  const invited = (await operator.listAll(`${base}/participations`)).filter((p) => p.campaignVersion === c.version);
  const toInvite = ['pp', 'dc', 'or', 'hw'].map((s) => BIZ[s]).filter((id) => !invited.some((p) => p.businessId === id));
  if (toInvite.length) {
    await operator.ok('POST', `${base}/invitations`, { body: { businessIds: toInvite } });
    step('money', `  invited ${toInvite.length} shop(s) to "${name.en}"`);
    // Hub operator, assigned with the invitations (there is no read endpoint for grants; the grant is an upsert).
    await operator.ok('POST', `${base}/operators`, {
      idempotent: `demo-story-winter-operator-${c.id}-v${c.version}`,
      body: { userId: fx.campaign.operatorUserId, permissions: ['fulfillment.read', 'fulfillment.operate'] },
    });
    step('money', `  hub operator assigned to "${name.en}"`);
  }
  const offers = {
    pp: [[VAR.khalas500, BRANCH.pp], [VAR.honey, BRANCH.pp]],
    or: [[VAR.cardamom, BRANCH.or]],
    hw: [[VAR.incense, BRANCH.hw], [VAR.attar, BRANCH.hw], [VAR.claypot, BRANCH.hw]],
  };
  for (const [shop, list] of Object.entries(offers)) {
    const owner = await as(OWNER_OF[shop]);
    const mine = (await owner.listAll(`/v1/businesses/${BIZ[shop]}/campaign-participations`)).find((p) => p.campaignId === c.id && p.campaignVersion === c.version);
    if (!mine) throw new Error(`${shopName(shop)} has no invitation to "${name.en}" v${c.version}`);
    if (mine.status === 'ACCEPTED') {
      step('money', `  ${shopName(shop)} already accepted "${name.en}"`);
      continue;
    }
    const detail = (await owner.ok('GET', `/v1/businesses/${BIZ[shop]}/campaign-participations/${mine.id}`)).data;
    const products = list.map(([variantId, branchId]) => ({ variantId, branchId, allocatedQuantity: 20, payoutPerUnitMinor: 1500, maxPerBox: 2 }));
    await owner.ok('POST', `/v1/businesses/${BIZ[shop]}/campaign-participations/${mine.id}/accept`, {
      body: { campaignVersion: detail.participation.campaignVersion, termsHash: detail.participation.termsHash, products },
    });
    step('money', `  ${shopName(shop)} accepted "${name.en}" with ${products.length} products`);
  }
  const now = (await operator.ok('GET', base)).data;
  const parts = (await operator.listAll(`${base}/participations`)).filter((p) => p.campaignVersion === now.version);
  const accepted = parts.filter((p) => p.status === 'ACCEPTED').length;
  const dc = parts.find((p) => p.businessId === BIZ.dc);
  step('money', `  "${name.en}" is ${now.status}: ${accepted} of ${parts.length} shops accepted, ${shopName('dc')} ${dc?.status ?? 'not invited'}, not validated (needs simulated funding live)`);
}

// ------------------------------------------------------------------------------------------------ summary

async function summary(anon, { visitorStory, visitor2Story, boxes, mainChallengeId }) {
  const progressOf = async (who, challengeId) => {
    const a = await as(who);
    const r = await a.call('GET', `/v1/me/passport?programId=${PROGRAM}`);
    const e = r.status === 200 ? r.body.data.challengeProgress?.find((x) => x.challengeId === challengeId) : null;
    return e ? `${e.count}/${e.target}${e.completed ? ' (completed)' : ''}` : '0/3';
  };
  const rewardsOf = async (who) => (await (await as(who)).listAll('/v1/me/rewards')).map((g) => `${g.definition?.title?.en} ${g.status}`).join('; ') || 'none';
  const x = (await (await as('owner2')).listAll(`/v1/businesses/${BIZ.dc}/challenges`)).find((c) => c.id === visitorStory.x.id);
  const adminCounts = async () => {
    const op = await as('operator');
    const r = `/v1/admin/regions/${REGION}`;
    const pending = (await op.listAll(`${r}/businesses?status=PENDING_REVIEW`)).map((b) => b.name?.en ?? b.id);
    const suspended = (await op.listAll(`${r}/businesses?status=SUSPENDED`)).map((b) => b.name?.en ?? b.id);
    const reports = (await op.listAll(`${r}/moderation`)).length;
    const cases = (await op.listAll(`${r}/support-cases`)).filter((c) => !['RESOLVED', 'CLOSED'].includes(c.status)).length;
    return `verification queue: ${pending.join(', ') || 'none'}; suspended: ${suspended.join(', ') || 'none'}; ${reports} open reports; ${cases} open support cases`;
  };
  const shops = [];
  for (const shop of ['pp', 'dc', 'or', 'hw']) {
    const b = (await anon.ok('GET', `/v1/businesses/${BIZ[shop]}`)).data;
    shops.push(`${b.name.en} ★${b.ratingAverage ?? '–'} (${b.ratingCount})`);
  }
  const rows = [
    ['visitor', `${await progressOf('visitor', mainChallengeId)} on "${MAIN_CHALLENGE_TITLE}" (one sale at Liwa Gahwa or Mezaira Pottery completes it); rewards: ${await rewardsOf('visitor')}`],
    ['visitor', `unreviewed completed order for "Rate your visit": ${visitorStory.v4.reference} (Moreeb Weaves); refunded: ${visitorStory.v2.reference} (partial), ${visitorStory.v3.reference} (full, stamp REVERSED)`],
    ['visitor2', `${await progressOf('visitor2', mainChallengeId)} on the main challenge; rewards: ${await rewardsOf('visitor2')}`],
    ['visitor3', `${await progressOf('visitor3', mainChallengeId)} (spare for a second live run)`],
    ['owner1', `READY pickup ${visitor2Story.pickup.reference}; cash refund REQUESTED on ${visitor2Story.s15.reference}; unreplied 4★ review; MANAGER at Moreeb Weaves`],
    ['ended challenge', `"${x.title.en}" ${x.status === 'ENDED' || Date.parse(x.endsAt) <= Date.now() ? 'ENDED' : `${x.status}, ends ${uae(x.endsAt)} (ENDED within a minute after)`}`],
    ['Liwa Box', `A ${boxes.boxA.reference} ${boxes.boxA.fulfillment.status} (collected); B ${boxes.boxB.reference} ${boxes.boxB.fulfillment.status} (Mezaira Pottery part delayed, 1 date syrup refunded)`],
    ['admin', await adminCounts()],
    ['ratings', shops.join(' · ')],
  ];
  console.log('\nDemo world:');
  for (const [k, v] of rows) console.log(`  ${k.padEnd(16)} ${v}`);
}

// ------------------------------------------------------------------------------------------------ main

async function main() {
  console.log(`demo story → ${BASE}`);
  const anon = new Actor('anon');
  await anon.expect(200, 'GET', '/health/ready');
  const mainChallenge = (await publicChallenges(anon)).find((c) => c.title.en === MAIN_CHALLENGE_TITLE);
  if (!mainChallenge) throw new Error(`challenge "${MAIN_CHALLENGE_TITLE}" is not live; run pnpm demo:content first`);

  // [access]
  await ensureSidrApplication();
  await ensureSuspendedStall();
  await ensureOwner1Manager(anon);
  await ensurePendingInvitation();

  // [catalog]
  const eveningBranchId = await ensureEveningBranch();
  await ensureBranchEndDates();
  const { VAR, PROD } = await ensureCatalog(eveningBranchId);
  await ensureProfiles();

  // [engage] — before any sale (offers only apply when passed explicitly; the story's sales never pass one).
  const OFFER = await ensureOffers(VAR);
  const POST = await ensurePosts(PROD, OFFER);
  await ensureEvents();
  await ensureVisitChallenge(anon);
  await ensurePalmPantryReward(mainChallenge.id);
  await ensureFollowsAndConsents();
  await ensureNewsletters();

  // [money] — the box hygiene first (box orders use the new version), the boxes last among purchases.
  const campaign = await ensureBoxCampaignHygiene(anon);
  const visitorStory = await ensureVisitorStory(VAR);
  await ensureVisitor3Story(VAR);
  const visitor2Story = await ensureVisitor2Story(VAR, POST);
  const boxes = await ensureBoxes(campaign);
  await ensureHistorySales(VAR);
  await ensureWinterCampaign(VAR);

  await summary(anon, { visitorStory, visitor2Story, boxes, mainChallengeId: mainChallenge.id });
  console.log('\nDEMO STORY OK');
}

main().catch((err) => {
  console.error(`\nDEMO STORY FAILED: ${err.message}`);
  process.exit(1);
});
