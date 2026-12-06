import { randomUUID } from 'node:crypto';
import { CryptoService } from '../../src/core/security/crypto.service';
import { PRIVACY_REQUESTS_JOB, PrivacyRequestsService, RETENTION_SWEEP_JOB } from '../../src/features/users/privacy/privacy-requests.service';
import { TestClient } from '../support/client';
import { createTestApp, TestApp } from '../support/harness';
import { addMember, createMerchantWorld, createUser } from '../support/factories/identity';
import { followDirect, grantConsentDirect } from '../support/factories/notifications';
import { createOrder, createSaleWorld, SaleWorld } from '../support/factories/orders-fixtures';

/**
 * BE-036 privacy, audit and retention against real PostgreSQL: request authorization, export scope and expiry,
 * staged deletion (restrict now, anonymize later) with transaction records retained, append-only audit, and the
 * configurable retention sweep. Synthetic data only; no legal retention period is asserted (D-011).
 */
describe('BE-036 privacy requests, audit and retention', () => {
  let t: TestApp;
  let crypto: CryptoService;
  let privacy: PrivacyRequestsService;
  beforeAll(async () => {
    t = await createTestApp();
    crypto = t.app.get(CryptoService);
    privacy = t.app.get(PrivacyRequestsService);
  });
  afterAll(() => t.close());

  const ADDRESS = 'Villa 7, Synthetic Oasis Road, Liwa';

  async function processRequests() {
    expect(await t.jobs.runNow(PRIVACY_REQUESTS_JOB)).toBe(true);
  }

  async function makeStale(userId: string) {
    await t.db.exec(`UPDATE sessions SET authenticated_at = now() - interval '1 day' WHERE user_id = $1`, [userId]);
  }

  async function deliveredOrder(w: SaleWorld, userId: string, status: 'COMPLETED' | 'CONFIRMED' = 'COMPLETED') {
    const o = await createOrder(t, w, { customerUserId: userId, channel: 'ONLINE', status });
    await t.db.exec(
      `INSERT INTO fulfillments(order_id, mode, status, address_encrypted, contact_encrypted) VALUES ($1,'MERCHANT_DELIVERY',$2,$3,$4)`,
      [o.orderId, status === 'COMPLETED' ? 'DELIVERED' : 'PENDING', crypto.encrypt(ADDRESS), crypto.encrypt('+971500000001')],
    );
    return o;
  }

  async function requestPrivacy(c: TestClient, kind: 'EXPORT' | 'DELETE', key: string | true = true) {
    return c.post('/v1/me/privacy-requests', { kind }, { idempotencyKey: key });
  }

  describe('request authorization', () => {
    it('requires a signed-in user, CSRF, an Idempotency-Key, a known kind and a recent OTP', async () => {
      const guest = await t.client().asGuest();
      expect((await requestPrivacy(guest, 'EXPORT')).status).toBe(401);

      const c = t.client();
      await c.login();
      expect((await c.post('/v1/me/privacy-requests', { kind: 'EXPORT' }, { idempotencyKey: true, noCsrf: true })).status).toBe(403);
      const noKey = await c.post('/v1/me/privacy-requests', { kind: 'EXPORT' });
      expect(noKey.status).toBe(400);
      expect(noKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
      const badKind = await requestPrivacy(c, 'ERASE_EVERYTHING' as 'EXPORT');
      expect(badKind.status).toBe(400);
      expect(badKind.body.error.code).toBe('VALIDATION_ERROR');

      await makeStale(c.userId!);
      const stale = await requestPrivacy(c, 'DELETE');
      expect(stale.status).toBe(401);
      expect(stale.body.error.code).toBe('RECENT_AUTH_REQUIRED');
      expect(await t.db.query(`SELECT 1 FROM privacy_requests WHERE user_id = $1`, [c.userId])).toHaveLength(0);
      expect((await t.db.one(`SELECT status FROM users WHERE id = $1`, [c.userId])).status).toBe('ACTIVE');
    });
  });

  describe('EXPORT', () => {
    it('exports only the verified user’s own data, encrypted at rest, downloadable with a recent OTP, audited', async () => {
      const w = await createSaleWorld(t);
      const c = t.client();
      const { phone } = await c.login();
      const userId = c.userId!;
      const mine = await deliveredOrder(w, userId);
      const other = await createUser(t.db);
      const theirs = await createOrder(t, w, { customerUserId: other.id });
      await followDirect(t.db, userId, w.businessId);
      await grantConsentDirect(t.db, { userId, businessId: w.businessId, channel: 'EMAIL' });

      const key = `export-${randomUUID()}`;
      const res = await requestPrivacy(c, 'EXPORT', key);
      expect(res.status).toBe(202);
      expect(res.body).toEqual({ data: { accepted: true, reference: expect.any(String) } });
      const id = res.body.data.reference as string;
      // Same key replays; a new key while the export is open returns the same request.
      const replay = await requestPrivacy(c, 'EXPORT', key);
      expect(replay.status).toBe(202);
      expect(replay.body.data.reference).toBe(id);
      expect((await requestPrivacy(c, 'EXPORT')).body.data.reference).toBe(id);
      expect(await t.db.query(`SELECT 1 FROM privacy_requests WHERE user_id = $1`, [userId])).toHaveLength(1);

      const pending = await c.get(`/v1/me/privacy-requests/${id}`);
      expect(pending.status).toBe(200);
      expect(pending.body.data).toMatchObject({ id, kind: 'EXPORT', status: 'REQUESTED' });
      expect((await c.get(`/v1/me/privacy-requests/${id}/export`)).body.error.code).toBe('EXPORT_NOT_READY');

      await processRequests();
      const done = await c.get('/v1/me/privacy-requests');
      expect(done.body.data[0]).toMatchObject({ id, status: 'COMPLETED', exportAvailableUntil: expect.any(String) });

      // At rest the document is ciphertext: neither the phone nor the address appears in the stored bytes.
      const stored = await t.db.one(`SELECT export_encrypted FROM privacy_requests WHERE id = $1`, [id]);
      const raw = (stored.export_encrypted as Buffer).toString('latin1');
      expect(raw).not.toContain(phone);
      expect(raw).not.toContain('Synthetic Oasis');

      // Another user cannot see or download it; the owner needs a recent OTP.
      const stranger = t.client();
      await stranger.login();
      expect((await stranger.get(`/v1/me/privacy-requests/${id}`)).status).toBe(404);
      expect((await stranger.get(`/v1/me/privacy-requests/${id}/export`)).status).toBe(404);
      await makeStale(userId);
      expect((await c.get(`/v1/me/privacy-requests/${id}/export`)).body.error.code).toBe('RECENT_AUTH_REQUIRED');
      await t.db.exec(`UPDATE sessions SET authenticated_at = now() WHERE user_id = $1`, [userId]);

      const dl = await c.get(`/v1/me/privacy-requests/${id}/export`);
      expect(dl.status).toBe(200);
      expect(dl.headers['content-disposition']).toBe(`attachment; filename="liwa-data-export-${id}.json"`);
      expect(dl.headers['cache-control']).toBe('no-store');
      const doc = dl.body;
      expect(doc).toMatchObject({ format: 'liwa.personal-data-export', formatVersion: 1, requestId: id });
      expect(doc.data.account).toMatchObject({ id: userId, verifiedIdentifiers: [{ kind: 'PHONE', identifier: phone }] });
      expect(doc.data.orders.map((o: { id: string }) => o.id)).toEqual([mine.orderId]);
      expect(doc.data.orders[0].fulfillment).toMatchObject({ mode: 'MERCHANT_DELIVERY', deliveryAddress: ADDRESS });
      expect(doc.data.follows).toEqual([expect.objectContaining({ businessId: w.businessId })]);
      expect(doc.data.communications.consents).toEqual([expect.objectContaining({ channel: 'EMAIL', granted: true })]);
      expect(doc.data.signIn.sessions.length).toBeGreaterThan(0);
      const text = JSON.stringify(doc);
      expect(text).not.toContain(theirs.orderId);
      expect(text).not.toContain(other.phone);
      expect(text).not.toMatch(/token_hash|code_hash|csrf|tokenHash|codeHash/i);

      const audits = await t.db.query(`SELECT action, detail FROM audit_events WHERE resource_id = $1 ORDER BY occurred_at, id`, [id]);
      expect(audits.map((a) => a.action)).toEqual(['privacy.export.requested', 'privacy.export.completed', 'privacy.export.downloaded']);
      expect(JSON.stringify(audits)).not.toContain(phone);

      // The user is told in-app that the export is ready (transactional notice, no consent needed).
      await t.drainOutbox();
      const inbox = await c.get('/v1/me/notifications');
      expect(inbox.body.data.map((n: { title: string }) => n.title)).toContain('Your data export is ready');

      // After the TTL the retention sweep destroys the document; the request stays as a record.
      await t.db.exec(`UPDATE privacy_requests SET export_expires_at = now() - interval '1 minute' WHERE id = $1`, [id]);
      expect((await c.get(`/v1/me/privacy-requests/${id}/export`)).status).toBe(410);
      await t.jobs.runNow(RETENTION_SWEEP_JOB);
      const purged = await t.db.one(`SELECT export_encrypted, export_purged_at FROM privacy_requests WHERE id = $1`, [id]);
      expect(purged.export_encrypted).toBeNull();
      expect(purged.export_purged_at).not.toBeNull();
      expect((await c.get(`/v1/me/privacy-requests/${id}`)).body.data).toMatchObject({ status: 'COMPLETED', exportExpired: true });
      const gone = await c.get(`/v1/me/privacy-requests/${id}/export`);
      expect(gone.status).toBe(410);
      expect(gone.body.error.code).toBe('EXPORT_EXPIRED');
    });
  });

  describe('DELETE', () => {
    it('is blocked by business ownership and open orders, with stable codes and no state change', async () => {
      const w = await createMerchantWorld(t.db);
      const owner = await t.client().actAs(w.owner.id);
      const blocked = await requestPrivacy(owner, 'DELETE');
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.code).toBe('DELETION_BLOCKED');
      expect(blocked.body.error.details).toEqual([{ code: 'BUSINESS_OWNER' }]);

      const sw = await createSaleWorld(t);
      const buyer = t.client();
      await buyer.login();
      await deliveredOrder(sw, buyer.userId!, 'CONFIRMED');
      const open = await requestPrivacy(buyer, 'DELETE');
      expect(open.status).toBe(422);
      expect(open.body.error.details).toEqual([{ code: 'OPEN_ORDERS' }]);
      expect((await t.db.one(`SELECT status FROM users WHERE id = $1`, [buyer.userId])).status).toBe('ACTIVE');
      expect((await buyer.get('/v1/me')).status).toBe(200);
      expect(await t.db.query(`SELECT 1 FROM privacy_requests WHERE user_id = $1`, [buyer.userId])).toHaveLength(0);
    });

    it('restricts at once, anonymizes after the grace period, keeps transaction records and frees the identifier', async () => {
      const w = await createSaleWorld(t);
      const c = t.client();
      const { phone } = await c.login();
      const userId = c.userId!;
      const second = await t.client().actAs(userId);
      const order = await deliveredOrder(w, userId);
      await t.db.exec(`INSERT INTO reviews(order_id, business_id, user_id, rating, body) VALUES ($1,$2,$3,1,$4)`, [
        order.orderId,
        w.businessId,
        userId,
        'Synthetic honest complaint about the dates',
      ]);
      await followDirect(t.db, userId, w.businessId);
      const consent = await grantConsentDirect(t.db, { userId, businessId: w.businessId, channel: 'EMAIL' });
      await t.db.exec(
        `INSERT INTO notifications(user_id, business_id, kind, channel, template_key, payload, deduplication_key, status)
         VALUES ($1,$2,'MARKETING','EMAIL','newsletter','{"title":"Weekly dates"}',$3,'QUEUED')`,
        [userId, w.businessId, `mkt-${randomUUID()}`],
      );
      const otherBiz = await createMerchantWorld(t.db);
      await addMember(t.db, { businessId: otherBiz.businessId, userId, role: 'STAFF', permissions: ['sales.create'] });
      const ratingBefore = await t.client().get(`/v1/businesses/${w.businessId}`);
      expect(ratingBefore.body.data.ratingCount).toBe(1);

      // Stage 1: restrict immediately.
      const res = await requestPrivacy(c, 'DELETE');
      expect(res.status).toBe(202);
      const id = res.body.data.reference as string;
      expect(String(res.headers['set-cookie'])).toMatch(/liwa_session=;/);
      expect((await second.get('/v1/me')).status).toBe(401);
      expect((await t.db.one(`SELECT status FROM users WHERE id = $1`, [userId])).status).toBe('DELETION_PENDING');
      expect(await t.db.query(`SELECT 1 FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`, [userId])).toHaveLength(0);
      expect(await t.db.query(`SELECT 1 FROM follows WHERE user_id = $1`, [userId])).toHaveLength(0);
      const consentRow = await t.db.one(`SELECT granted, source FROM communication_consents WHERE id = $1`, [consent.id]);
      expect(consentRow).toEqual({ granted: false, source: 'ACCOUNT_DELETION' });
      expect(await t.db.query(`SELECT source FROM consent_events WHERE consent_id = $1`, [consent.id])).toEqual([{ source: 'ACCOUNT_DELETION' }]);
      expect((await t.db.one(`SELECT count(*)::int AS n FROM notification_suppressions WHERE user_id = $1 AND active`, [userId])).n).toBe(4);
      expect((await t.db.one(`SELECT status FROM notifications WHERE user_id = $1 AND kind = 'MARKETING'`, [userId])).status).toBe('SUPPRESSED');
      expect((await t.db.one(`SELECT status FROM business_memberships WHERE user_id = $1 AND business_id = $2`, [userId, otherBiz.businessId])).status).toBe(
        'REVOKED',
      );
      // Signing in again is refused while deletion is pending (past the resend cooldown of the first login).
      await t.db.exec(`UPDATE otp_challenges SET created_at = now() - interval '10 minutes' WHERE identifier_hash = $1`, [
        crypto.hashToken(`PHONE:${phone}`, 'identifier'),
      ]);
      const again = t.client();
      const challenge = await again.post('/v1/auth/otp/request', { identifier: phone, channel: 'PHONE', purpose: 'LOGIN' });
      expect(challenge.status).toBe(202);
      const refused = await again.post('/v1/auth/otp/verify', {
        challengeId: challenge.body.data.challengeId,
        code: t.otp.latest(phone)!.code,
        termsVersion: '2026-12-01',
      });
      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe('ACCOUNT_UNAVAILABLE');

      // Stage 2 waits for its due time.
      await t.db.exec(`UPDATE privacy_requests SET due_at = now() + interval '1 hour' WHERE id = $1`, [id]);
      expect(await privacy.processDue()).toBe(0);
      expect((await t.db.one(`SELECT status FROM privacy_requests WHERE id = $1`, [id])).status).toBe('REQUESTED');
      await t.db.exec(`UPDATE privacy_requests SET due_at = now() WHERE id = $1`, [id]);
      await processRequests();

      const req = await t.db.one(`SELECT status, completed_at, outcome FROM privacy_requests WHERE id = $1`, [id]);
      expect(req.status).toBe('COMPLETED');
      expect(req.outcome.erased).toMatchObject({
        'account.identifiersDeleted': 1,
        'account.profileAnonymized': 1,
        'orders.deliveryContactsDestroyed': 1,
        'orders.transactionRecordsRetained': 1,
        'reviews.reviewsRemoved': 1,
      });
      const user = await t.db.one(`SELECT display_name, status FROM users WHERE id = $1`, [userId]);
      expect(user).toEqual({ display_name: 'Deleted user', status: 'ANONYMIZED' });
      expect(await t.db.query(`SELECT 1 FROM user_identities WHERE user_id = $1`, [userId])).toHaveLength(0);
      expect(await t.db.query(`SELECT 1 FROM otp_challenges WHERE initiating_user_id = $1`, [userId])).toHaveLength(0);
      expect(await t.db.query(`SELECT 1 FROM otp_challenges WHERE identifier_hash = $1`, [crypto.hashToken(`PHONE:${phone}`, 'identifier')])).toHaveLength(0);
      // Transaction evidence stays (D-011), without the delivery address/contact.
      const kept = await t.db.one(`SELECT customer_user_id, total_minor FROM orders WHERE id = $1`, [order.orderId]);
      expect(kept.customer_user_id).toBe(userId);
      const f = await t.db.one(`SELECT address_encrypted, contact_encrypted FROM fulfillments WHERE order_id = $1`, [order.orderId]);
      expect(f).toEqual({ address_encrypted: null, contact_encrypted: null });
      // The review leaves public listings and the rating; its text is erased.
      const review = await t.db.one(`SELECT status, body FROM reviews WHERE order_id = $1`, [order.orderId]);
      expect(review).toEqual({ status: 'REMOVED_BY_AUTHOR', body: '' });
      expect((await t.client().get(`/v1/businesses/${w.businessId}`)).body.data.ratingCount).toBe(0);
      expect(await t.db.query(`SELECT 1 FROM notifications WHERE user_id = $1`, [userId])).toHaveLength(0);
      // Consent evidence is retained (withdrawn) so no future marketing can claim permission.
      expect((await t.db.one(`SELECT granted FROM communication_consents WHERE id = $1`, [consent.id])).granted).toBe(false);

      const audit = await t.db.one(`SELECT detail FROM audit_events WHERE action = 'privacy.deletion.completed' AND resource_id = $1`, [userId]);
      expect(audit.detail.privacyRequestId).toBe(id);
      const auditText = JSON.stringify(await t.db.query(`SELECT detail, reason FROM audit_events WHERE actor_user_id = $1 OR resource_id = $1`, [userId]));
      expect(auditText).not.toContain(phone);
      expect(auditText).not.toContain('Synthetic Oasis');

      // The phone number is free again: signing in creates a NEW account, never the erased one.
      const fresh = t.client();
      await fresh.login(phone);
      expect(fresh.userId).not.toBe(userId);

      // Re-running is a no-op.
      expect(await privacy.processDue()).toBe(0);
    });

    it('postpones (never drops) a deletion when an obligation opens during the grace period', async () => {
      const w = await createSaleWorld(t);
      const c = t.client();
      await c.login();
      const order = await createOrder(t, w, { customerUserId: c.userId! });
      const id = (await requestPrivacy(c, 'DELETE')).body.data.reference as string;
      await t.db.exec(`UPDATE orders SET financial_status = 'REFUND_PENDING' WHERE id = $1`, [order.orderId]);
      expect(await privacy.processDue()).toBe(0);
      const req = await t.db.one(`SELECT status, last_error_code, due_at > now() AS later FROM privacy_requests WHERE id = $1`, [id]);
      expect(req).toEqual({ status: 'PROCESSING', last_error_code: 'BLOCKED:REFUND_OR_DISPUTE_OPEN', later: true });
      expect((await t.db.one(`SELECT status FROM users WHERE id = $1`, [c.userId])).status).toBe('DELETION_PENDING');

      await t.db.exec(`UPDATE orders SET financial_status = 'REFUNDED' WHERE id = $1`, [order.orderId]);
      await t.db.exec(`UPDATE privacy_requests SET due_at = now() WHERE id = $1`, [id]);
      expect(await privacy.processDue()).toBe(1);
      expect((await t.db.one(`SELECT status FROM users WHERE id = $1`, [c.userId])).status).toBe('ANONYMIZED');
    });

    it('rejects an export that a deletion overtook instead of assembling it for an erased account', async () => {
      const c = t.client();
      await c.login();
      const exportId = (await requestPrivacy(c, 'EXPORT')).body.data.reference as string;
      expect((await requestPrivacy(c, 'DELETE')).status).toBe(202);
      await processRequests();
      const exp = await t.db.one(`SELECT status, export_encrypted, reason FROM privacy_requests WHERE id = $1`, [exportId]);
      expect(exp.status).toBe('REJECTED');
      expect(exp.export_encrypted).toBeNull();
    });
  });

  describe('audit history', () => {
    it('is append-only for the application', async () => {
      await t.db.exec(`INSERT INTO audit_events(action, resource_type, request_id) VALUES ('test.append', 'test', 'req-append-only')`);
      await expect(t.db.exec(`UPDATE audit_events SET action = 'rewritten' WHERE request_id = 'req-append-only'`)).rejects.toThrow(/append-only/);
      await expect(t.db.exec(`DELETE FROM audit_events WHERE request_id = 'req-append-only'`)).rejects.toThrow(/append-only/);
      expect(await t.db.query(`SELECT action FROM audit_events WHERE request_id = 'req-append-only'`)).toEqual([{ action: 'test.append' }]);
    });

    it('redacts secret-looking and contact fields in audit detail', async () => {
      const { AuditService } = await import('../../src/core/audit/audit.service');
      await t.app.get(AuditService).record({
        action: 'test.redaction',
        resourceType: 'test',
        detail: { otpCode: '123456', sessionToken: 'abc', phone: '+971500000009', nested: { deliveryAddress: 'x', kept: 'ok' } },
      });
      const row = await t.db.one(`SELECT detail FROM audit_events WHERE action = 'test.redaction'`);
      expect(row.detail).toEqual({
        otpCode: '[redacted]',
        sessionToken: '[redacted]',
        phone: '[redacted]',
        nested: { deliveryAddress: '[redacted]', kept: 'ok' },
      });
    });
  });

  describe('retention sweep', () => {
    it('purges only data past its configured window and records PII-free counters', async () => {
      const w = await createSaleWorld(t);
      const u = await createUser(t.db);
      const otp = (age: string) =>
        t.db.one<{ id: string }>(
          `INSERT INTO otp_challenges(identifier_hash, destination_encrypted, purpose, code_hash, expires_at)
           VALUES ($1,$2,'LOGIN','h', now() - $3::interval) RETURNING id`,
          [randomUUID(), crypto.encrypt('+971500000002'), age],
        );
      const oldOtp = await otp('8 days');
      const newOtp = await otp('1 day');
      const idem = (age: string, status: string) =>
        t.db.one<{ id: string }>(
          `INSERT INTO idempotency_records(actor_scope, operation, key, request_hash, status, expires_at)
           VALUES ('user:x','op',$1,'h',$2, now() - $3::interval) RETURNING id`,
          [randomUUID(), status, age],
        );
      const oldIdem = await idem('8 days', 'COMPLETED');
      const stuck = await idem('30 days', 'PROCESSING');
      const recentIdem = await idem('1 day', 'COMPLETED');
      const oldOrder = await deliveredOrder(w, u.id);
      await t.db.exec(`UPDATE orders SET completed_at = now() - interval '31 days' WHERE id = $1`, [oldOrder.orderId]);
      const recentOrder = await deliveredOrder(w, u.id);
      const proof = await t.db.one<{ id: string }>(
        `INSERT INTO visitor_proofs(user_id, purpose, token_hash, expires_at) VALUES ($1,'VISIT',$2, now() - interval '2 days') RETURNING id`,
        [u.id, randomUUID()],
      );

      const counts = await privacy.sweep();
      expect(counts).toMatchObject({
        'signIn.verificationChallengesExpired': expect.any(Number),
        'core.idempotencyRecords': expect.any(Number),
        'orders.deliveryContactsExpired': 1,
        'visits.visitorProofsExpired': expect.any(Number),
      });
      const ids = async (table: string, list: string[]) =>
        (await t.db.query<{ id: string }>(`SELECT id FROM ${table} WHERE id = ANY($1::uuid[])`, [list])).map((r) => r.id).sort();
      expect(await ids('otp_challenges', [oldOtp.id, newOtp.id])).toEqual([newOtp.id]);
      expect(await ids('idempotency_records', [oldIdem.id, stuck.id, recentIdem.id])).toEqual([stuck.id, recentIdem.id].sort());
      expect(await ids('visitor_proofs', [proof.id])).toEqual([]);
      const contact = async (orderId: string) =>
        (await t.db.one(`SELECT address_encrypted IS NOT NULL AS has FROM fulfillments WHERE order_id = $1`, [orderId])).has;
      expect(await contact(oldOrder.orderId)).toBe(false);
      expect(await contact(recentOrder.orderId)).toBe(true);

      const audit = await t.db.one(`SELECT detail FROM audit_events WHERE action = 'retention.sweep' ORDER BY occurred_at DESC LIMIT 1`);
      expect(audit.detail.counts['orders.deliveryContactsExpired']).toBe(1);
      expect(audit.detail.policy).toEqual({ verificationChallengeDays: 7, idempotencyDays: 7, deliveryContactDays: 30 });
    });
  });

  it('runs every registered contributor in a deterministic order (account last)', async () => {
    const { PersonalDataRegistry } = await import('../../src/core/privacy/personal-data.registry');
    const names = t.app.get(PersonalDataRegistry).all().map((c) => c.name);
    expect(names[0]).toBe('signIn');
    expect(names[names.length - 1]).toBe('account');
    expect(names).toEqual(
      expect.arrayContaining(['access', 'checkouts', 'communications', 'follows', 'media', 'orders', 'passport', 'reviews', 'rewards', 'routes', 'visits']),
    );
  });
});
