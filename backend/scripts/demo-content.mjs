#!/usr/bin/env node
/**
 * BE-039 demo content: the parts of the demo world that must go through the REAL API (so every domain rule runs),
 * on top of `pnpm demo:seed` / `pnpm demo:reset`. Drives a RUNNING local/demo API over HTTP with cookies + CSRF,
 * signing in as the fixture users through the dev OTP inbox:
 *   1. demo wallets  — visitor@ and visitor2@ hold at least AED 500 of simulated demo money (topped up to AED 1,000);
 *   2. passport challenge — the fixture `challenge`, created and published by the regional operator;
 *   3. reward — the fixture `reward`, created by its issuing business (owner3@), linked to that challenge, activated;
 *   4. Liwa Box campaign — the fixture `campaign`: operator creates it, invites the merchants, each owner accepts its
 *      own products/payouts/allocations, the operator assigns the hub operator, validates the economics (commits
 *      simulated funding only if the worst-case proof needs it) and publishes.
 * Idempotent: every step checks what already exists first and prints "already present" instead of acting again; an
 * unpublished campaign is resumed where it stopped. Exits 1 on the first failure with the API response body.
 *
 * Usage: node scripts/demo-content.mjs [baseUrl]   (default http://localhost:4000)
 * Needs APP_ENV=local|demo, OTP_PROVIDER=dev-inbox, DEMO_FEATURES_ENABLED=true and the demo seed loaded.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.argv[2] ?? 'http://localhost:4000').replace(/\/+$/, '');
const here = path.dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(fs.readFileSync(path.resolve(here, '../../docs/Liwa-Documentation-v1.0/docs/examples/demo-fixtures.json'), 'utf8'));

/** A wallet below this is topped up … */
const WALLET_MINIMUM_MINOR = 50_000;
/** … to this balance (one credit is at most AED 1,000, the API limit). */
const WALLET_TARGET_MINOR = 100_000;
const CONSOLIDATED_MODES = new Set(['HUB_PICKUP', 'HUB_DELIVERY']);

class Actor {
  constructor(name) {
    this.name = name;
    this.cookies = new Map();
    this.csrfToken = undefined;
  }
  /** `idempotent: true` sends a fresh Idempotency-Key; a string sends that exact key (replayable). */
  async call(method, path, { body, idempotent = false, ifMatch } = {}) {
    const headers = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && this.csrfToken) headers['x-csrf-token'] = this.csrfToken;
    if (idempotent) headers['idempotency-key'] = typeof idempotent === 'string' ? idempotent : `demo-content-${randomUUID()}`;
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
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }
    return { status: res.status, body: json, headers: res.headers };
  }
  async expect(status, method, path, opts) {
    const r = await this.call(method, path, opts);
    if (r.status !== status) throw new Error(`${this.name}: ${method} ${path} → ${r.status} (expected ${status}) ${JSON.stringify(r.body)}`);
    return r.body;
  }
  /** Every item of a cursor-paginated list endpoint. */
  async listAll(path) {
    const items = [];
    let cursor = null;
    do {
      const sep = path.includes('?') ? '&' : '?';
      const page = await this.expect(200, 'GET', `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      items.push(...page.data);
      cursor = page.page?.nextCursor ?? null;
    } while (cursor);
    return items;
  }
  async refreshCsrf() {
    this.csrfToken = (await this.expect(200, 'GET', '/v1/auth/csrf')).data.csrfToken;
  }
  async login(email) {
    await this.refreshCsrf();
    const ch = await this.requestOtp(email);
    const inbox = await this.expect(200, 'GET', `/v1/dev/otp-inbox/latest?destination=${encodeURIComponent(email)}`);
    const user = await this.expect(200, 'POST', '/v1/auth/otp/verify', {
      body: { challengeId: ch.data.challengeId, code: inbox.data.code, termsVersion: '2026-12-01', locale: 'en' },
    });
    await this.refreshCsrf(); // CSRF is bound to the new session
    return user.data;
  }
  /**
   * OTP request; waits out a resend cooldown or the per-IP request limit (at most 15 minutes, as on a first full run,
   * which signs in about fifteen fixture users) instead of failing.
   */
  async requestOtp(email) {
    const path = '/v1/auth/otp/request';
    for (let attempt = 0; ; attempt++) {
      const r = await this.call('POST', path, { body: { identifier: email, channel: 'EMAIL', purpose: 'LOGIN' } });
      if (r.status === 202) return r.body;
      const wait = Math.ceil(Number(r.body?.error?.details?.[0]?.retryAfterSeconds));
      if (r.status !== 429 || !Number.isFinite(wait) || wait > 900 || attempt >= 3) {
        throw new Error(`${this.name}: POST ${path} → ${r.status} (expected 202) ${JSON.stringify(r.body)}`);
      }
      console.log(`  … waiting ${wait + 1} s for the sign-in rate limit (${email})`);
      await sleep((wait + 1) * 1000);
    }
  }
}

const step = (msg) => console.log(`✔ ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const aed = (minor) => `AED ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Signed-in actors by email, created on first use (keeps OTP requests well under the per-IP rate limit). */
const sessions = new Map();
async function as(email) {
  if (!sessions.has(email)) {
    const a = new Actor(email);
    await a.login(email);
    sessions.set(email, a);
  }
  return sessions.get(email);
}

const userById = new Map(fx.users.map((u) => [u.id, u]));
const operatorEmail = fx.users.find((u) => u.roleIntent === 'COMMUNITY_ADMIN').email;
const ownerEmailOf = (businessId) => userById.get(fx.businesses.find((b) => b.id === businessId).ownerUserId).email;
const businessName = (businessId) => fx.businesses.find((b) => b.id === businessId).name.en;

// ------------------------------------------------------------------------------------------------ 1. demo wallets

async function ensureWallets() {
  for (const u of fx.users.filter((x) => x.roleIntent === 'CUSTOMER')) {
    const visitor = await as(u.email);
    const wallet = (await visitor.expect(200, 'GET', '/v1/me/demo-wallet')).data;
    if (wallet.balanceMinor >= WALLET_MINIMUM_MINOR) {
      step(`demo wallet of ${u.email}: ${aed(wallet.balanceMinor)} already present (at least ${aed(WALLET_MINIMUM_MINOR)})`);
      continue;
    }
    const credit = WALLET_TARGET_MINOR - wallet.balanceMinor;
    const after = (await visitor.expect(201, 'POST', '/v1/me/demo-wallet/credits', { body: { amountMinor: credit }, idempotent: true })).data;
    step(`demo wallet of ${u.email}: added ${aed(credit)} of simulated demo money, balance now ${aed(after.balanceMinor)}`);
  }
}

// ------------------------------------------------------------------------------------------------ 2. passport challenge

/** The live public challenge with the fixture title, if any. */
async function publicChallenge(anon) {
  const regionId = fx.passportProgram.regionId;
  const items = await anon.listAll(`/v1/challenges?regionId=${regionId}`);
  return items.find((c) => c.title.en === fx.challenge.title.en && c.programId === fx.passportProgram.id) ?? null;
}

async function ensureChallenge(anon) {
  const existing = await publicChallenge(anon);
  if (existing) {
    step(`passport challenge "${existing.title.en}" already present (${existing.status}, ${existing.id})`);
    return existing.id;
  }
  const ch = fx.challenge;
  const regionId = fx.passportProgram.regionId;
  const operator = await as(operatorEmail);
  // There is no list of regional drafts, so the create call uses a FIXED Idempotency-Key: if an earlier run created
  // the draft but stopped before publishing, the API replays that draft (within its 24 h replay window).
  const draft = (
    await operator.expect(201, 'POST', `/v1/admin/regions/${regionId}/challenges`, {
      body: { programId: ch.programId, title: ch.title, rules: ch.rules, startsAt: ch.startsAt, endsAt: ch.endsAt },
      idempotent: `demo-content-challenge-${ch.id}`,
    })
  ).data;
  const published = (
    await operator.expect(201, 'POST', `/v1/admin/regions/${regionId}/challenges/${draft.id}/publish`, { idempotent: true })
  ).data;
  step(
    `passport challenge "${published.title.en}" created and ${published.status} ` +
      `(${published.rules.targetCount} purchases at ${published.rules.minimumDistinctBusinesses} different makers, until ${published.endsAt.slice(0, 10)})`,
  );
  return published.id;
}

// ------------------------------------------------------------------------------------------------ 3. reward

async function ensureReward(challengeId) {
  const rw = fx.reward;
  const businessId = rw.issuerBusinessId;
  const owner = await as(ownerEmailOf(businessId));
  const managed = await owner.listAll(`/v1/businesses/${businessId}/management/rewards`);
  let reward = managed.find((r) => r.title.en === rw.title.en && r.status !== 'ENDED');
  if (reward && reward.status !== 'DRAFT') {
    step(`reward "${reward.title.en}" of ${businessName(businessId)} already present (${reward.status}, ${reward.issuedCount}/${reward.quantityCap} issued)`);
    return;
  }
  if (!reward) {
    reward = (
      await owner.expect(201, 'POST', `/v1/businesses/${businessId}/rewards`, {
        body: {
          // The fixture links the reward to the fixture challenge; the API assigned that challenge its own id.
          ...(rw.challengeId ? { challengeId } : {}),
          title: rw.title,
          kind: rw.kind,
          terms: rw.terms,
          quantityCap: rw.quantityCap,
          fundingReference: rw.fundingReference,
          validUntil: rw.validUntil,
        },
        idempotent: true,
      })
    ).data;
  }
  const active = (await owner.expect(201, 'POST', `/v1/businesses/${businessId}/rewards/${reward.id}/activate`, { idempotent: true })).data;
  step(
    `reward "${active.title.en}" created by ${businessName(businessId)} and ${active.status} ` +
      `(${active.quantityCap} available${active.challengeId ? ', granted on completing the challenge' : ''})`,
  );
}

// ------------------------------------------------------------------------------------------------ 4. Liwa Box campaign

function campaignBody(cf) {
  return {
    name: cf.name,
    kind: cf.kind,
    priceMinor: cf.priceMinor,
    rules: cf.rules,
    fulfillmentPlan: cf.fulfillmentPlan,
    startsAt: cf.startsAt,
    endsAt: cf.endsAt,
    costPolicy: cf.costPolicy,
  };
}

/** The fixture's eligible products grouped by business, in ParticipationInput.products shape. */
function productsByBusiness(cf) {
  const out = new Map();
  for (const p of cf.eligibleProducts) {
    const list = out.get(p.businessId) ?? [];
    list.push({
      variantId: p.variantId,
      branchId: p.branchId,
      allocatedQuantity: p.allocatedQuantity,
      payoutPerUnitMinor: p.payoutPerUnitMinor,
      maxPerBox: p.maxPerBox,
    });
    out.set(p.businessId, list);
  }
  return out;
}

async function ensureCampaign(anon) {
  const cf = fx.campaign;
  const regionId = cf.regionId;
  const live = (await anon.listAll(`/v1/campaigns?regionId=${regionId}`)).find((c) => c.name.en === cf.name.en);
  if (live) {
    const shops = new Set(live.eligibleProducts.map((p) => p.businessId)).size;
    step(`Liwa Box campaign "${live.name.en}" already present (${live.status} v${live.version}, ${live.eligibleProducts.length} products from ${shops} shops)`);
    return;
  }

  const operator = await as(operatorEmail);
  const admin = `/v1/admin/regions/${regionId}/campaigns`;
  const managed = await operator.listAll(admin);
  let c = managed.find((x) => x.name.en === cf.name.en && !['ENDED', 'CANCELLED'].includes(x.status));
  if (c && (c.status === 'PUBLISHED' || c.status === 'PAUSED')) {
    // PUBLISHED but not listed publicly cannot normally happen; PAUSED is an operator decision the script respects.
    step(`Liwa Box campaign "${c.name.en}" already present (${c.status} v${c.version}; left as it is)`);
    return;
  }
  if (c) {
    step(`Liwa Box campaign "${c.name.en}" found unpublished (${c.status} v${c.version}) — resuming`);
  } else {
    c = (await operator.expect(201, 'POST', admin, { body: campaignBody(cf), idempotent: true })).data;
    step(`Liwa Box campaign "${c.name.en}" created (${c.status} v${c.version}, ${aed(c.priceMinor)} for ${c.rules.itemCount} items)`);
  }
  const base = `${admin}/${c.id}`;

  // Invitations: every fixture merchant, to the latest version.
  const products = productsByBusiness(cf);
  const businessIds = [...products.keys()];
  const invited = (await operator.listAll(`${base}/participations`)).filter((p) => p.campaignVersion === c.version);
  const toInvite = businessIds.filter((id) => !invited.some((p) => p.businessId === id));
  if (toInvite.length) {
    await operator.expect(201, 'POST', `${base}/invitations`, { body: { businessIds: toInvite }, idempotent: true });
    step(`invited ${toInvite.length} merchant(s): ${toInvite.map(businessName).join(', ')}`);
  }

  // Each owner accepts its OWN products, payouts and allocations (an administrator cannot accept for a merchant).
  for (const businessId of businessIds) {
    const owner = await as(ownerEmailOf(businessId));
    const mine = (await owner.listAll(`/v1/businesses/${businessId}/campaign-participations`)).find(
      (p) => p.campaignId === c.id && p.campaignVersion === c.version,
    );
    if (!mine) throw new Error(`${businessName(businessId)} has no invitation to campaign ${c.id} v${c.version}`);
    if (mine.status === 'ACCEPTED') continue;
    if (mine.status !== 'INVITED' && mine.status !== 'PROPOSED') {
      throw new Error(`${businessName(businessId)} participation is ${mine.status}; it cannot accept version ${c.version}`);
    }
    const terms = (await owner.expect(200, 'GET', `/v1/businesses/${businessId}/campaign-participations/${mine.id}`)).data;
    const accepted = (
      await owner.expect(201, 'POST', `/v1/businesses/${businessId}/campaign-participations/${mine.id}/accept`, {
        body: { campaignVersion: terms.participation.campaignVersion, termsHash: terms.participation.termsHash, products: products.get(businessId) },
        idempotent: true,
      })
    ).data;
    const payout = accepted.products.reduce((s, p) => s + p.payoutPerUnitMinor, 0) / accepted.products.length;
    step(`${businessName(businessId)} accepted v${accepted.campaignVersion} with ${accepted.products.length} products (payout ${aed(payout)} per item)`);
  }

  // Consolidated fulfillment (hub pickup/delivery) needs a named, authorized operator. The grant is an upsert.
  if (CONSOLIDATED_MODES.has(cf.fulfillmentPlan.mode)) {
    await operator.expect(201, 'POST', `${base}/operators`, {
      body: { userId: cf.operatorUserId, permissions: ['fulfillment.read', 'fulfillment.operate'] },
      idempotent: true,
    });
    step(`fulfillment operator assigned for ${cf.fulfillmentPlan.mode}: ${userById.get(cf.operatorUserId)?.displayName ?? cf.operatorUserId}`);
  }

  // Economics proof of the exact worst-case box; simulated sponsor funding only when that box is not covered.
  let proof = (await operator.expect(200, 'POST', `${base}/validate`, { body: {} })).data;
  if (!proof.valid) {
    const deficit = Math.max(0, proof.maximumMerchantPayoutMinor + proof.otherCostsUpperBoundMinor - proof.guaranteedRevenueMinor);
    const missing = deficit * cf.rules.maxBoxes - proof.committedFundingMinor;
    if (deficit === 0 || missing <= 0) throw new Error(`economics validation failed: ${JSON.stringify(proof)}`);
    await operator.expect(201, 'POST', `${base}/funding`, {
      body: {
        funderName: 'Demo community fund (simulated)',
        commitmentReference: `SIMULATED-BOX-FUNDING-${randomUUID()}`,
        committedMinor: missing,
        isSimulated: true,
      },
      idempotent: true,
    });
    step(`committed ${aed(missing)} of simulated sponsor funding for the worst-case box`);
    proof = (await operator.expect(200, 'POST', `${base}/validate`, { body: {} })).data;
    if (!proof.valid) throw new Error(`economics validation still fails after funding: ${JSON.stringify(proof)}`);
  }
  step(
    `economics validated for v${proof.campaignVersion}: worst-case box costs ${aed(proof.maximumMerchantPayoutMinor + proof.otherCostsUpperBoundMinor)} ` +
      `(payouts ${aed(proof.maximumMerchantPayoutMinor)} + costs ${aed(proof.otherCostsUpperBoundMinor)}) against ${aed(proof.guaranteedRevenueMinor)} paid, ` +
      `${proof.safeBoxCap} boxes covered`,
  );

  const latest = (await operator.expect(200, 'GET', base)).data;
  const published = (await operator.expect(201, 'POST', `${base}/publish`, { body: {}, idempotent: true, ifMatch: latest.version })).data;
  step(
    `Liwa Box campaign "${published.name.en}" ${published.status} v${published.version}: ${published.eligibleProducts.length} products, ` +
      `${published.rules.itemCount} items from ${published.rules.minimumDistinctBusinesses}-${published.rules.maximumDistinctBusinesses} shops, ` +
      `${aed(published.priceMinor)}, until ${published.endsAt.slice(0, 10)}`,
  );
}

// ------------------------------------------------------------------------------------------------ 10. After Liwa
// Book ahead (migration 0660): the official 2026 results as verified badges (entered by the community admin), each
// farm's and maker's season (Bishara, Tanbeet, champion dates for Ramadan, Talli and Sadu made to order), and a few
// visitor bookings so the visitor app and the merchant's "Book ahead" screen both have a season in motion.

const RESULTS_URL = 'https://www.wam.ae/en/article/c1dski4-22nd-edition-liwa-dates-festival-successfully';
const LIWA_DATES_FESTIVAL = { en: 'Liwa Dates Festival', ar: 'مهرجان ليوا للرطب' };
const AWARDS = [
  { businessId: '00000000-0000-4000-8000-000000000100', category: { en: 'Khalas', ar: 'خلاص' }, place: 1 },
  { businessId: '00000000-0000-4000-8000-000000000100', category: { en: 'Dabbas', ar: 'دباس' }, place: 3 },
];

const SEASON_OFFERS = [
  {
    businessId: '00000000-0000-4000-8000-000000000100',
    kind: 'BISHARA',
    title: { en: 'Bishara: the first Khalas rutab', ar: 'البشارة: أول رطب الخلاص' },
    unit: { en: '1 kg gift basket', ar: 'سلة هدية ١ كغ' },
    variety: 'Khalas',
    priceMinor: 18_000,
    depositMinor: 5_000,
    capacity: 40,
    maxPerBooking: 6,
    windowStart: '2027-05-25',
    windowEnd: '2027-06-25',
  },
  {
    businessId: '00000000-0000-4000-8000-000000000100',
    kind: 'TANBEET',
    title: { en: 'Tanbeet kit for your home palm', ar: 'عدّة تنبيت لنخلتك في البيت' },
    unit: { en: '3 fresh pollen spathes', ar: '٣ طلع طازجة' },
    priceMinor: 9_500,
    depositMinor: 3_000,
    capacity: 60,
    maxPerBooking: 4,
    windowStart: '2027-02-01',
    windowEnd: '2027-03-10',
  },
  {
    businessId: '00000000-0000-4000-8000-000000000100',
    kind: 'CHAMPION',
    award: 'Khalas',
    title: { en: 'Champion Khalas for Ramadan', ar: 'خلاص الأبطال لرمضان' },
    unit: { en: '2 kg box', ar: 'علبة ٢ كغ' },
    variety: 'Khalas',
    priceMinor: 22_000,
    depositMinor: 6_000,
    capacity: 50,
    maxPerBooking: 6,
    windowStart: '2027-02-01',
    windowEnd: '2027-03-05',
  },
  {
    businessId: '00000000-0000-4000-8000-000000000100',
    kind: 'BISHARA',
    title: { en: 'Bishara: the first Naghal rutab', ar: 'البشارة: أول رطب النغال' },
    unit: { en: '1 kg gift basket', ar: 'سلة هدية ١ كغ' },
    variety: 'Naghal',
    priceMinor: 15_000,
    depositMinor: 4_000,
    capacity: 30,
    maxPerBooking: 6,
    windowStart: '2027-05-18',
    windowEnd: '2027-06-15',
  },
  {
    businessId: '00000000-0000-4000-8000-000000000100',
    kind: 'CHAMPION',
    award: 'Dabbas',
    title: { en: 'Champion Dabbas for Ramadan', ar: 'دبّاس الأبطال لرمضان' },
    unit: { en: '2 kg box', ar: 'علبة ٢ كغ' },
    variety: 'Dabbas',
    priceMinor: 16_000,
    depositMinor: 4_000,
    capacity: 30,
    maxPerBooking: 6,
    windowStart: '2027-02-01',
    windowEnd: '2027-03-05',
  },
  {
    businessId: '00000000-0000-4000-8000-000000000101',
    kind: 'MADE_TO_ORDER',
    title: { en: 'Talli trim made for Eid', ar: 'تلي مصنوع للعيد' },
    unit: { en: 'One abaya trim', ar: 'حاشية عباءة واحدة' },
    priceMinor: 45_000,
    depositMinor: 15_000,
    capacity: 8,
    maxPerBooking: 2,
    windowStart: '2027-01-10',
    windowEnd: '2027-03-06',
    occasions: ['EID_AL_FITR', 'OTHER'],
  },
  {
    businessId: '00000000-0000-4000-8000-000000000101',
    kind: 'MADE_TO_ORDER',
    title: { en: 'Al Sadu set for a wedding', ar: 'طقم سدو للعرس' },
    unit: { en: 'Cushion set of 4', ar: 'طقم ٤ مساند' },
    priceMinor: 120_000,
    depositMinor: 40_000,
    capacity: 6,
    maxPerBooking: 1,
    windowStart: '2027-03-15',
    windowEnd: '2027-09-30',
    occasions: ['WEDDING', 'EID_AL_ADHA'],
  },
];

/** Visitor bookings: [visitorKey, offer title, body]. */
const SEASON_BOOKINGS = [
  [
    'visitor',
    'Bishara: the first Khalas rutab',
    {
      quantity: 2,
      paymentMethod: 'APPLE_PAY',
      recipients: [
        { name: 'Umm Khalid', city: 'AL_AIN', phone: '+971 50 000 0101' },
        { name: 'Saeed', city: 'ABU_DHABI' },
      ],
      giftMessage: 'The first rutab of the season, from Liwa.',
    },
  ],
  ['visitor', 'Tanbeet kit for your home palm', { quantity: 1, paymentMethod: 'APPLE_PAY' }],
  ['visitor', 'Talli trim made for Eid', { quantity: 1, paymentMethod: 'APPLE_PAY', occasion: 'EID_AL_FITR', dueDate: '2027-03-04', note: 'Gold and green, for my daughter' }],
  ['visitor2', 'Bishara: the first Khalas rutab', { quantity: 1, paymentMethod: 'GOOGLE_PAY', recipients: [{ name: 'Hamad', city: 'DUBAI' }] }],
  ['visitor2', 'Champion Khalas for Ramadan', { quantity: 2, paymentMethod: 'PROVIDER_CARD' }],
  ['visitor3', 'Tanbeet kit for your home palm', { quantity: 2, paymentMethod: 'APPLE_PAY' }],
  ['visitor3', 'Al Sadu set for a wedding', { quantity: 1, paymentMethod: 'APPLE_PAY', occasion: 'WEDDING', dueDate: '2027-06-20', note: 'Red and black, our family pattern' }],
];

async function ensureAfterLiwa(anon) {
  // 1. Official results, by the community admin.
  const admin = await as(operatorEmail);
  const current = await admin.expect(200, 'GET', `/v1/admin/regions/${REGION_ID}/awards`);
  const awardIds = new Map();
  let entered = 0;
  for (const a of AWARDS) {
    const found = current.data.find((x) => !x.revokedAt && x.businessId === a.businessId && x.category.en === a.category.en && x.seasonYear === 2026);
    if (found) {
      awardIds.set(`${a.businessId}:${a.category.en}`, found.id);
      continue;
    }
    const created = await admin.expect(201, 'POST', `/v1/admin/regions/${REGION_ID}/awards`, {
      body: { businessId: a.businessId, competition: LIWA_DATES_FESTIVAL, category: a.category, place: a.place, seasonYear: 2026, sourceUrl: RESULTS_URL },
    });
    awardIds.set(`${a.businessId}:${a.category.en}`, created.data.id);
    entered += 1;
  }

  // 2. Each shop's season.
  const offerIds = new Map();
  let opened = 0;
  for (const o of SEASON_OFFERS) {
    const owner = await as(ownerEmailOf(o.businessId));
    const mine = await owner.expect(200, 'GET', `/v1/businesses/${o.businessId}/management/season-offers`);
    const existing = mine.data.find((x) => x.title.en === o.title.en && x.status !== 'CLOSED');
    if (existing) {
      offerIds.set(o.title.en, { id: existing.id, businessId: o.businessId });
      continue;
    }
    const { award, businessId, ...body } = o;
    const created = await owner.expect(201, 'POST', `/v1/businesses/${businessId}/season-offers`, {
      body: { ...body, ...(award ? { awardId: awardIds.get(`${businessId}:${award}`) } : {}) },
    });
    offerIds.set(o.title.en, { id: created.data.id, businessId: o.businessId });
    opened += 1;
  }

  // 3. Visitors book (once per visitor and offer).
  let booked = 0;
  for (const [key, title, body] of SEASON_BOOKINGS) {
    const visitor = await as(emailOf(key));
    const offer = offerIds.get(title);
    const mine = await visitor.expect(200, 'GET', '/v1/me/season-bookings');
    if (mine.data.some((b) => b.offer.id === offer.id)) continue;
    await visitor.expect(201, 'POST', `/v1/season-offers/${offer.id}/bookings`, { body });
    booked += 1;
  }

  // 4. The maker accepts the Eid Talli order and shares the halfway photo.
  const talli = offerIds.get('Talli trim made for Eid');
  const maker = await as(ownerEmailOf(talli.businessId));
  const orders = await maker.expect(200, 'GET', `/v1/businesses/${talli.businessId}/management/season-bookings?offerId=${talli.id}`);
  for (const b of orders.data.filter((x) => x.status === 'BOOKED')) {
    await maker.expect(200, 'POST', `/v1/businesses/${talli.businessId}/season-bookings/${b.id}/accept`, {
      body: { madeBy: 'Shamsa with her granddaughter Maitha', note: 'We start this week, in your colours.' },
    });
    await maker.expect(200, 'POST', `/v1/businesses/${talli.businessId}/season-bookings/${b.id}/progress`, {
      body: { photoUrl: '/photos/weaving.jpg', note: 'Half the trim is done.' },
    });
  }
  const open = await anon.expect(200, 'GET', '/v1/season-offers?limit=50');
  step(`after Liwa: ${entered} results entered, ${opened} offers opened, ${booked} bookings (${open.data.length} open to book)`);
}

// ------------------------------------------------------------------------------------------------ main

// ------------------------------------------------------------------------------------------------ 5. reviews
// Real purchases, then reviews: the owner opens a checkout at the stall, the visitor claims it, the owner records cash
// with the handover (order COMPLETED), and the visitor reviews that order. So every rating on Explore is backed by a
// completed order, exactly as for any visitor.

const REVIEWS = {
  '00000000-0000-4000-8000-000000000100': [
    ['visitor2', 5, 'The Khalas were soft and fresh. Uncle Hamdan let us taste three kinds first.'],
    ['visitor3', 4, 'Good dates, fair price. The festival stall gets busy after Asr.'],
  ],
  '00000000-0000-4000-8000-000000000101': [
    ['visitor', 5, 'Beautiful sadu weaving. She showed us how the pattern is made.'],
    ['visitor2', 4, 'Lovely small bag, well made. Card was not accepted, bring cash.'],
  ],
  '00000000-0000-4000-8000-000000000102': [
    ['visitor', 5, 'Best gahwa on the trip, with cardamom and saffron. Very welcoming.'],
    ['visitor2', 5, 'Bought beans to take home. They ground them for us on the spot.'],
    ['visitor3', 4, 'Strong and fragrant. A little wait, but worth it.'],
  ],
  '00000000-0000-4000-8000-000000000103': [
    ['visitor3', 5, 'The kids painted their own pot. Patient teacher, great memory.'],
    ['visitor', 4, 'Nice local pottery. Pack it well for the drive back.'],
  ],
  '00000000-0000-4000-8000-000000000106': [
    ['visitor2', 5, 'Moreeb at sunset was unreal. Safe driver, no rush.'],
    ['visitor', 4, 'Great ride. Bring water and a scarf for the sand.'],
  ],
  '00000000-0000-4000-8000-000000000107': [
    ['visitor3', 5, 'Calm camels and a kind guide. Perfect for our first time.'],
    ['visitor2', 4, 'Short trek but lovely. The sunrise slot is the best one.'],
  ],
  '00000000-0000-4000-8000-000000000108': [
    ['visitor', 5, 'Held a falcon for the first time. They explained everything.'],
    ['visitor3', 5, 'Amazing show and photos. The kids still talk about it.'],
  ],
  '00000000-0000-4000-8000-000000000109': [
    ['visitor', 5, 'Tastes like home. The luqaimat were warm and crispy.'],
    ['visitor2', 5, 'Machboos was generous and full of flavour. Will come back.'],
    ['visitor3', 4, 'Very good food. Call ahead at lunch, it sells out.'],
  ],
  '00000000-0000-4000-8000-00000000010a': [
    ['visitor3', 5, 'Proper karak, not too sweet. Quick and friendly.'],
    ['visitor', 4, 'Good karak and chips oman sandwich. Cheap and fast.'],
  ],
  '00000000-0000-4000-8000-00000000010b': [
    ['visitor2', 5, 'Saw the Milky Way from the dunes. Warm blankets and tea.'],
    ['visitor', 4, 'Quiet, clean camp and a clear sky. Dinner was simple but good.'],
  ],
};
const emailOf = (key) => `${key}@example.invalid`;
const nameOf = (key) => fx.users.find((u) => u.email === emailOf(key)).displayName;
const branchOf = (businessId) => fx.branches.find((b) => b.businessId === businessId).id;
const productsOf = (businessId) => fx.products.filter((p) => p.businessId === businessId);

/** One in-person purchase, cash with handover: returns the COMPLETED order id. */
async function completedPurchase(businessId, visitorKey, variantId) {
  const owner = await as(ownerEmailOf(businessId));
  const draft = (
    await owner.expect(201, 'POST', `/v1/businesses/${businessId}/checkouts`, {
      body: { branchId: branchOf(businessId), lines: [{ variantId, quantity: 1 }] },
      idempotent: true,
    })
  ).data;
  const opened = (await owner.expect(201, 'POST', `/v1/businesses/${businessId}/checkouts/${draft.id}/open`, { idempotent: true, ifMatch: draft.version }))
    .data;
  const token = opened.checkoutUrl.slice(opened.checkoutUrl.indexOf('#') + 1);
  const visitor = await as(emailOf(visitorKey));
  const preview = (await visitor.expect(200, 'GET', `/v1/checkout-links/${token}`)).data;
  const claimed = (
    await visitor.expect(201, 'POST', `/v1/checkout-links/${token}/claim`, {
      body: { acceptedVersion: preview.version ?? preview.checkout?.version, confirmedMerchantAndTotal: true },
      idempotent: true,
    })
  ).data;
  const paid = (
    await owner.expect(201, 'POST', `/v1/businesses/${businessId}/checkouts/${claimed.id}/confirm-manual-payment`, {
      body: { method: 'CASH', tenderedMinor: claimed.money.totalMinor, handoverConfirmed: true, acceptedVersion: claimed.version },
      idempotent: true,
    })
  ).data;
  return paid.checkout.orderIds[0];
}

async function ensureReviews(anon) {
  let added = 0;
  for (const [businessId, reviews] of Object.entries(REVIEWS)) {
    const existing = await anon.listAll(`/v1/businesses/${businessId}/reviews`);
    const products = productsOf(businessId);
    for (const [i, [visitorKey, rating, body]] of reviews.entries()) {
      if (existing.some((r) => r.authorDisplayName === nameOf(visitorKey))) continue;
      const orderId = await completedPurchase(businessId, visitorKey, products[i % products.length].variant.id);
      const visitor = await as(emailOf(visitorKey));
      await visitor.expect(201, 'POST', `/v1/orders/${orderId}/reviews`, { body: { rating, body }, idempotent: true });
      added += 1;
    }
  }
  step(added ? `reviews: added ${added} verified-purchase review(s)` : 'reviews: already present');
}

// ------------------------------------------------------------------------------------------------ 6. open orders
// The orders board of Al Hamra Dates (owner1, the one-tap owner): pickup orders paid through the simulated card,
// spread over New, Preparing and Ready, so the board has cards to move during the demo.

const REGION_ID = fx.passportProgram.regionId;
const BOARD_BUSINESS = '00000000-0000-4000-8000-000000000100';
const BOARD_ORDERS = [
  ['visitor', [[0, 2]], 'PICKUP', null],
  ['visitor2', [[1, 1], [2, 1]], 'PICKUP', null],
  ['visitor3', [[0, 1], [1, 1]], 'PICKUP', 'PREPARING'],
  ['visitor', [[2, 3]], 'PICKUP', 'PREPARING'],
  ['visitor2', [[0, 4]], 'PICKUP', 'READY'],
  ['visitor3', [[1, 2]], 'PICKUP', null],
];
const OPEN = new Set(['CONFIRMED', 'PREPARING', 'READY']);

async function ensureOpenOrders() {
  const owner = await as(ownerEmailOf(BOARD_BUSINESS));
  const before = await owner.listAll(`/v1/businesses/${BOARD_BUSINESS}/orders`);
  const open = before.filter((o) => OPEN.has(o.status)).length;
  const fresh = before.filter((o) => o.status === 'CONFIRMED').length;
  if (open >= 4 && fresh >= 3) {
    step(`orders board of ${businessName(BOARD_BUSINESS)}: ${open} open order(s) already present`);
    return;
  }
  // A board already in use (cards moved on during a demo) only gets its New column topped up to three.
  const plan = open >= 4 ? BOARD_ORDERS.filter((o) => !o[3]).slice(0, 3 - fresh) : BOARD_ORDERS;
  const products = productsOf(BOARD_BUSINESS);
  for (const [visitorKey, lines, mode, target] of plan) {
    const visitor = await as(emailOf(visitorKey));
    const intent = (
      await visitor.expect(201, 'POST', '/v1/orders', {
        body: {
          businessId: BOARD_BUSINESS,
          branchId: branchOf(BOARD_BUSINESS),
          lines: lines.map(([p, quantity]) => ({ variantId: products[p].variant.id, quantity })),
          fulfillment: { mode },
        },
        idempotent: true,
      })
    ).data;
    // The visitor app's AirPay path: a simulated card payment, then the checkout is read until PAID.
    const attempt = await visitor.call('POST', `/v1/checkouts/${intent.checkout.id}/payment-attempts`, {
      body: { method: 'PROVIDER_CARD', acceptedVersion: intent.checkout.version },
      idempotent: true,
    });
    if (attempt.status !== 201 && attempt.status !== 202) throw new Error(`payment attempt → ${attempt.status} ${JSON.stringify(attempt.body)}`);
    await visitor.expect(201, 'POST', `/v1/demo/payment-simulator/attempts/${attempt.body.data.id}/complete`, { body: { outcome: 'SUCCEEDED' } });
    let paid = false;
    for (let i = 0; i < 40 && !paid; i++) {
      paid = (await visitor.expect(200, 'GET', `/v1/checkouts/${intent.checkout.id}`)).data.status === 'PAID';
      if (!paid) await sleep(500);
    }
    if (!paid) throw new Error(`checkout ${intent.checkout.id} was not PAID within 20 s`);
    if (!target) continue;
    const order = (await owner.listAll(`/v1/businesses/${BOARD_BUSINESS}/orders`)).find(
      (o) => o.status === 'CONFIRMED' && !before.some((b) => b.id === o.id),
    );
    if (!order) continue;
    let version = order.version;
    for (const toStatus of target === 'READY' ? ['PREPARING', 'READY'] : ['PREPARING']) {
      version = (
        await owner.expect(201, 'POST', `/v1/businesses/${BOARD_BUSINESS}/orders/${order.id}/fulfillment`, {
          body: { toStatus },
          idempotent: true,
          ifMatch: version,
        })
      ).data.version;
    }
    before.push(order);
  }
  const after = (await owner.listAll(`/v1/businesses/${BOARD_BUSINESS}/orders`)).filter((o) => OPEN.has(o.status));
  const count = (s) => after.filter((o) => o.status === s).length;
  step(`orders board of ${businessName(BOARD_BUSINESS)}: ${count('CONFIRMED')} new, ${count('PREPARING')} preparing, ${count('READY')} ready`);
}

// ------------------------------------------------------------------------------------------------ 7. events
// "Return to Liwa": a season of real-looking events, dated from today so the demo always has something on.

/** `YYYY-MM-DDTHH:MM:00+04:00`, `days` after today in Liwa. */
function liwaAt(days, hhmm) {
  const today = new Date(Date.now() + 4 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
  return `${today}T${hhmm}:00+04:00`;
}

const EVENTS = [
  {
    title: { en: 'Liwa Date Festival', ar: 'مهرجان ليوا للرطب' },
    description: { en: 'Date auctions, farm stalls and heritage shows at the festival grounds.', ar: 'مزادات الرطب وأكشاك المزارع وعروض التراث في أرض المهرجان.' },
    from: [-2, '16:00'], to: [9, '22:00'], address: 'Liwa Date Festival grounds, Mezaira', at: [23.1118, 53.7765],
  },
  {
    title: { en: 'Moreeb Dune night climb', ar: 'تسلق كثيب مرعب ليلاً' },
    description: { en: 'Watch the 4x4 hill climb under floodlights at Tal Moreeb.', ar: 'شاهد تسلق السيارات تحت الأضواء في تل مرعب.' },
    from: [3, '18:30'], to: [3, '23:00'], address: 'Tal Moreeb, Liwa', at: [22.9926, 54.0446],
  },
  {
    title: { en: 'Heritage souq evening', ar: 'أمسية السوق التراثي' },
    description: { en: 'Local makers, gahwa and live ayyala in Mezaira.', ar: 'حرفيون محليون وقهوة وعيالة حية في مزيرعة.' },
    from: [1, '17:00'], to: [1, '22:00'], address: 'Mezaira heritage square', at: [23.1386, 53.7872],
  },
  {
    business: '00000000-0000-4000-8000-000000000103',
    title: { en: 'Family pottery class', ar: 'درس فخار للعائلة' },
    description: { en: 'Shape and paint your own pot. Kids welcome.', ar: 'شكّل ولوّن قطعتك الخاصة. الأطفال مرحب بهم.' },
    from: [2, '16:00'], to: [2, '18:00'], price: 6000,
  },
  {
    business: '00000000-0000-4000-8000-00000000010b',
    title: { en: 'Stargazing night', ar: 'ليلة مراقبة النجوم' },
    description: { en: 'Telescope, tea and a guide to the winter sky.', ar: 'تلسكوب وشاي ودليل لسماء الشتاء.' },
    from: [0, '20:00'], to: [0, '23:30'], price: 12000,
  },
  {
    business: '00000000-0000-4000-8000-000000000108',
    title: { en: 'Falcon flying show', ar: 'عرض طيران الصقور' },
    description: { en: 'See the falcons fly and hold one on the glove.', ar: 'شاهد الصقور تطير واحمل واحداً على القفاز.' },
    from: [4, '16:30'], to: [4, '18:00'], price: 3000,
  },
  {
    business: '00000000-0000-4000-8000-000000000102',
    title: { en: 'Gahwa tasting morning', ar: 'صباح تذوق القهوة' },
    description: { en: 'Three roasts, fresh dates and the story of Emirati coffee.', ar: 'ثلاث تحميصات ورطب طازج وحكاية القهوة الإماراتية.' },
    from: [5, '09:00'], to: [5, '11:00'], price: 2500,
  },
];

async function ensureEvents(anon) {
  const published = new Set((await anon.listAll(`/v1/events?regionId=${REGION_ID}`)).map((e) => e.title.en));
  const todo = EVENTS.filter((e) => !published.has(e.title.en));
  if (!todo.length) {
    step('events: already present');
    return;
  }
  const operator = await as(operatorEmail);
  const regionalTitles = new Set((await operator.listAll(`/v1/admin/regions/${REGION_ID}/events`)).map((e) => e.title.en));
  let added = 0;
  for (const e of todo) {
    const body = {
      title: e.title,
      description: e.description,
      startsAt: liwaAt(...e.from),
      endsAt: liwaAt(...e.to),
      status: 'PUBLISHED',
      ...(e.price ? { priceMinor: e.price } : {}),
    };
    if (e.business) {
      const owner = await as(ownerEmailOf(e.business));
      const mine = await owner.listAll(`/v1/businesses/${e.business}/management/events`);
      if (regionalTitles.has(e.title.en) || mine.some((x) => x.title.en === e.title.en)) continue;
      const branch = fx.branches.find((b) => b.businessId === e.business);
      await owner.expect(201, 'POST', `/v1/businesses/${e.business}/events`, {
        body: { ...body, branchId: branch.id, publicAddress: branch.publicAddress, coordinates: branch.coordinates },
        idempotent: true,
      });
    } else {
      if (regionalTitles.has(e.title.en)) continue;
      await operator.expect(201, 'POST', `/v1/admin/regions/${REGION_ID}/events`, {
        body: { ...body, publicAddress: e.address, coordinates: { latitude: e.at[0], longitude: e.at[1] } },
        idempotent: true,
      });
    }
    added += 1;
  }
  step(added ? `events: published ${added}` : 'events: already present');
}

// ------------------------------------------------------------------------------------------------ 8. Live Liwa posts
// Each shop says what is happening today, so the Live feed reads like a real morning in Liwa.

const POSTS = [
  ['00000000-0000-4000-8000-000000000109', 'ANNOUNCEMENT', 'Machboos is ready', 'المجبوس جاهز', 'Fresh from the pot until 2 PM. Luqaimat all afternoon.', 'طازج حتى الثانية ظهراً. لقيمات طوال العصر.'],
  ['00000000-0000-4000-8000-000000000102', 'PRODUCT', 'New saffron roast', 'تحميصة الزعفران الجديدة', 'Small batch, roasted this morning.', 'كمية صغيرة، محمصة هذا الصباح.'],
  ['00000000-0000-4000-8000-000000000106', 'ANNOUNCEMENT', 'Sunset rides open', 'رحلات الغروب متاحة', 'Two seats left for the 4:30 PM ride to Moreeb.', 'بقي مقعدان لرحلة الرابعة والنصف إلى مرعب.'],
  ['00000000-0000-4000-8000-000000000101', 'PRODUCT', 'Sadu cushions are back', 'عادت وسائد السدو', 'Hand-woven this week in red and black.', 'منسوجة يدوياً هذا الأسبوع بالأحمر والأسود.'],
  ['00000000-0000-4000-8000-00000000010a', 'ANNOUNCEMENT', 'Karak and chips oman', 'كرك وخبز بشيبس عمان', 'Open late tonight for the festival crowd.', 'مفتوح حتى وقت متأخر الليلة لزوار المهرجان.'],
  ['00000000-0000-4000-8000-000000000107', 'ANNOUNCEMENT', 'Sunrise trek tomorrow', 'رحلة الشروق غداً', 'Meet at 6 AM. Tea and dates on the dune.', 'اللقاء السادسة صباحاً. شاي وتمر على الكثيب.'],
  ['00000000-0000-4000-8000-000000000103', 'PRODUCT', 'Fresh from the kiln', 'خرج من الفرن', 'New incense burners, painted by hand.', 'مباخر جديدة ملونة يدوياً.'],
  ['00000000-0000-4000-8000-000000000108', 'ANNOUNCEMENT', 'Meet the falcons', 'تعرّف على الصقور', 'Free photo with a falcon at the festival today.', 'صورة مجانية مع صقر في المهرجان اليوم.'],
  ['00000000-0000-4000-8000-00000000010b', 'ANNOUNCEMENT', 'Clear sky tonight', 'سماء صافية الليلة', 'Perfect for stars. Book a blanket by the fire.', 'مثالية للنجوم. احجز مكاناً قرب النار.'],
];

async function ensurePosts(anon) {
  const live = new Set((await anon.listAll(`/v1/feed?regionId=${REGION_ID}`)).map((p) => p.title?.en));
  let added = 0;
  for (const [i, [businessId, kind, en, ar, bodyEn, bodyAr]] of POSTS.entries()) {
    if (live.has(en)) continue;
    const owner = await as(ownerEmailOf(businessId));
    const mine = await owner.listAll(`/v1/businesses/${businessId}/management/posts`);
    if (mine.some((p) => p.title.en === en)) continue;
    const product = kind === 'PRODUCT' ? productsOf(businessId)[0] : undefined;
    const draft = (
      await owner.expect(201, 'POST', `/v1/businesses/${businessId}/posts`, {
        body: {
          kind,
          title: { en, ar },
          body: { en: bodyEn, ar: bodyAr },
          branchId: branchOf(businessId),
          ...(product ? { productId: product.id } : {}),
          // A little apart, so the feed has an order: newest first.
          startsAt: new Date(Date.now() - (POSTS.length - i) * 7 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
        },
        idempotent: true,
      })
    ).data;
    await owner.expect(201, 'POST', `/v1/businesses/${businessId}/posts/${draft.id}/publish`, { body: {}, idempotent: true });
    added += 1;
  }
  step(added ? `Live Liwa: published ${added} post(s)` : 'Live Liwa: posts already present');
}

// ------------------------------------------------------------------------------------------------ 9. product photos
// Every demo product gets a real photo through the merchant's own upload path (upload intent → PUT → complete →
// APPROVED → attached to the product), so the catalog, the shop page and Ask Liwa all show it. The photos are the
// licensed ones the visitor app already uses (docs/PHOTO-CREDITS.md).

const PHOTO_DIR = path.resolve(here, '../../frontend/apps/customer/public/photos');
const PRODUCT_PHOTOS = {
  300: 'dates', 301: 'honey', 302: 'coffee', 303: 'sadu', 304: 'soap', 305: 'weaving', 306: 'coffee', 307: 'spices', 308: 'dates',
  309: 'incense', 310: 'dunes', 311: 'sadu', 312: 'dunebash', 313: 'quad', 314: 'sandboard', 315: 'camelride', 316: 'camelsunset',
  317: 'camel', 318: 'falcon', 319: 'falcon2', '31a': 'luqaimat', '31b': 'machboos', '31c': 'harees', '31d': 'karak', '31e': 'chebab',
  '31f': 'stars', 320: 'bbq',
};

async function uploadPhoto(owner, businessId, key) {
  const bytes = fs.readFileSync(path.join(PHOTO_DIR, `${key}.jpg`));
  const intent = (
    await owner.expect(201, 'POST', '/v1/media/upload-intents', {
      body: { businessId, regionId: REGION_ID, kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: bytes.length, filename: 'product.jpg' },
      idempotent: true,
    })
  ).data;
  const put = await fetch(new URL(intent.uploadUrl, BASE), { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: bytes });
  if (put.status !== 204 && put.status !== 200) throw new Error(`photo upload ${key} → ${put.status} ${await put.text()}`);
  let asset = (await owner.expect(202, 'POST', `/v1/media/${intent.assetId}/complete`, { idempotent: true })).data;
  for (let i = 0; i < 60 && (asset.status === 'PROCESSING' || asset.status === 'PENDING_UPLOAD'); i++) {
    await sleep(500);
    asset = (await owner.expect(200, 'GET', `/v1/media/${intent.assetId}`)).data;
  }
  if (asset.status !== 'APPROVED') throw new Error(`photo ${key} ended ${asset.status} (${asset.reason ?? 'no reason'})`);
  return asset.id;
}

async function ensureProductPhotos(anon) {
  let added = 0;
  for (const p of fx.products) {
    const key = PRODUCT_PHOTOS[p.id.slice(-3)] ?? PRODUCT_PHOTOS[Number(p.id.slice(-3))];
    if (!key) continue;
    // The public product already shows a photo: nothing to sign in for.
    const pub = await anon.call('GET', `/v1/products/${p.id}`);
    if (pub.status === 200 && (pub.body.data.mediaIds?.length ?? pub.body.data.media?.length ?? 0) > 0) continue;
    const owner = await as(ownerEmailOf(p.businessId));
    const current = (await owner.expect(200, 'GET', `/v1/businesses/${p.businessId}/catalog/${p.id}`)).data;
    if ((current.mediaIds?.length ?? current.media?.length ?? 0) > 0) continue;
    const assetId = await uploadPhoto(owner, p.businessId, key);
    await owner.expect(200, 'PATCH', `/v1/businesses/${p.businessId}/products/${p.id}`, {
      body: {
        name: current.name,
        ...(current.description ? { description: current.description } : {}),
        category: current.category,
        mediaIds: [assetId],
      },
      ifMatch: current.version,
    });
    added += 1;
  }
  step(added ? `product photos: attached ${added}` : 'product photos: already present');
}

// ------------------------------------------------------------------------------------------------ 10. home delivery
// After the trip: the shops whose goods travel well deliver them. Tours and hot food stay pickup only.

const DELIVERING = ['100', '101', '102', '103'].map((n) => `00000000-0000-4000-8000-000000000${n}`);
const DELIVERY_FEE_MINOR = 2_500;

async function ensureHomeDelivery(anon) {
  let turnedOn = 0;
  for (const businessId of DELIVERING) {
    const path = `/v1/businesses/${businessId}/branches/${branchOf(businessId)}/fulfillment`;
    if ((await anon.expect(200, 'GET', path)).data.delivery) continue;
    const owner = await as(ownerEmailOf(businessId));
    await owner.expect(200, 'PUT', path, { body: { pickup: true, delivery: true, deliveryFeeMinor: DELIVERY_FEE_MINOR } });
    turnedOn += 1;
  }
  step(turnedOn ? `home delivery: on for ${turnedOn} shops (${aed(DELIVERY_FEE_MINOR)})` : 'home delivery: already on');
}

async function main() {
  console.log(`demo content → ${BASE}`);
  const anon = new Actor('anon');
  await anon.expect(200, 'GET', '/health/ready');
  await ensureWallets();
  const challengeId = await ensureChallenge(anon);
  await ensureReward(challengeId);
  await ensureCampaign(anon);
  await ensureReviews(anon);
  await ensureOpenOrders();
  await ensureEvents(anon);
  await ensurePosts(anon);
  await ensureProductPhotos(anon);
  await ensureAfterLiwa(anon);
  await ensureHomeDelivery(anon);
  console.log('\nDEMO CONTENT OK');
}

main().catch((err) => {
  console.error(`\nDEMO CONTENT FAILED: ${err.message}`);
  process.exit(1);
});
