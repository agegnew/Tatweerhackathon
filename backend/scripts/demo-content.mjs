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
  /** OTP request; waits out the short per-address resend cooldown (e.g. right after an earlier run) instead of failing. */
  async requestOtp(email) {
    const path = '/v1/auth/otp/request';
    for (let attempt = 0; ; attempt++) {
      const r = await this.call('POST', path, { body: { identifier: email, channel: 'EMAIL', purpose: 'LOGIN' } });
      if (r.status === 202) return r.body;
      const wait = r.body?.error?.details?.[0]?.retryAfterSeconds;
      if (r.status !== 429 || !Number.isInteger(wait) || wait > 60 || attempt >= 2) {
        throw new Error(`${this.name}: POST ${path} → ${r.status} (expected 202) ${JSON.stringify(r.body)}`);
      }
      console.log(`  … waiting ${wait + 1} s for the OTP resend cooldown of ${email}`);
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

// ------------------------------------------------------------------------------------------------ main

async function main() {
  console.log(`demo content → ${BASE}`);
  const anon = new Actor('anon');
  await anon.expect(200, 'GET', '/health/ready');
  await ensureWallets();
  const challengeId = await ensureChallenge(anon);
  await ensureReward(challengeId);
  await ensureCampaign(anon);
  console.log('\nDEMO CONTENT OK');
}

main().catch((err) => {
  console.error(`\nDEMO CONTENT FAILED: ${err.message}`);
  process.exit(1);
});
