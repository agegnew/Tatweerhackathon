import request from 'supertest';
import { createTestApp, TestApp } from '../support/harness';
import { TestClient } from '../support/client';
import { addMember, addRegionMember, createMerchantWorld, createUser } from '../support/factories/identity';
import { makeJpeg, makeMp4, makePdf, makePng, PLANTED_GPS } from '../support/factories/media';
import { LocalMediaStorage } from '../../src/core/storage/local-media-storage';
import { MediaStorage } from '../../src/core/storage/media-storage';
import { MEDIA_EXPIRE_UPLOADS_JOB, MEDIA_PROCESS_JOB } from '../../src/features/media/media-processor.service';

type World = Awaited<ReturnType<typeof createMerchantWorld>>;

describe('BE-008 safe media upload and publication', () => {
  let t: TestApp;
  let storage: MediaStorage;
  let local: LocalMediaStorage;
  beforeAll(async () => {
    t = await createTestApp();
    storage = t.app.get(MediaStorage);
    local = t.app.get(LocalMediaStorage);
  });
  afterAll(() => t.close());
  afterEach(() => jest.restoreAllMocks());

  const has = (buf: Buffer, text: string) => buf.includes(Buffer.from(text, 'latin1'));
  const pathOf = (url: string) => new URL(url).pathname;
  const server = () => t.app.getHttpServer();

  function getBinary(path: string) {
    return request(server())
      .get(path)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
  }

  function putBytes(uploadUrl: string, bytes: Buffer, contentType: string) {
    return request(server()).put(pathOf(uploadUrl)).set('Content-Type', contentType).send(bytes);
  }

  async function intent(c: TestClient, w: World, over: Record<string, unknown> = {}) {
    return c.post(
      '/v1/media/upload-intents',
      { businessId: w.businessId, regionId: w.regionId, kind: 'IMAGE', mimeType: 'image/png', sizeBytes: 100, filename: 'photo.png', ...over },
      { idempotencyKey: true },
    );
  }

  /** Full client flow: intent → signed PUT → complete. `declare` lets a test lie about type/size. */
  async function upload(c: TestClient, w: World, bytes: Buffer, opts: { kind?: string; mimeType: string; declaredSize?: number; altText?: object }) {
    const i = await intent(c, w, {
      kind: opts.kind ?? 'IMAGE',
      mimeType: opts.mimeType,
      sizeBytes: opts.declaredSize ?? bytes.length,
      ...(opts.altText ? { altText: opts.altText } : {}),
    });
    expect(i.status).toBe(201);
    const put = await putBytes(i.body.data.uploadUrl, bytes, opts.mimeType);
    expect(put.status).toBe(204);
    const done = await c.post(`/v1/media/${i.body.data.assetId}/complete`, undefined, { idempotencyKey: true });
    expect(done.status).toBe(202);
    return { assetId: i.body.data.assetId as string, uploadUrl: i.body.data.uploadUrl as string, result: done.body.data };
  }

  async function merchant() {
    const w = await createMerchantWorld(t.db);
    return { w, owner: await t.client().actAs(w.owner.id) };
  }

  describe('upload intents', () => {
    it('creates a constrained intent with a server-generated private key; client values never shape the key', async () => {
      const { w, owner } = await merchant();
      const res = await intent(owner, w, { filename: '../../../etc/passwd.png', sizeBytes: 2048 });
      expect(res.status).toBe(201);
      const { assetId, uploadUrl, requiredHeaders, expiresAt } = res.body.data;
      expect(uploadUrl).toMatch(/^http:\/\/localhost:4000\/v1\/media\/objects\/upload\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      expect(requiredHeaders).toEqual({ 'Content-Type': 'image/png' });
      expect(new Date(expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
      const row = await t.db.one(`SELECT object_key, status, uploaded_by, business_id, approved_object_key FROM media_assets WHERE id = $1`, [assetId]);
      expect(row).toEqual({ object_key: `originals/b-${w.businessId}/${assetId}`, status: 'PENDING_UPLOAD', uploaded_by: w.owner.id, business_id: w.businessId, approved_object_key: null });
      // The replay (signed URL) is stored encrypted, never in clear text.
      const record = await t.db.one(`SELECT response_body, response_body_encrypted FROM idempotency_records WHERE operation = 'createUploadIntent' ORDER BY created_at DESC LIMIT 1`);
      expect(record.response_body).toBeNull();
      expect(record.response_body_encrypted).toBeInstanceOf(Buffer);
    });

    it('rejects disallowed types, oversized declarations, client-chosen state and foreign scopes', async () => {
      const { w, owner } = await merchant();
      expect((await intent(owner, w, { mimeType: 'image/svg+xml' })).body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      expect((await intent(owner, w, { mimeType: 'text/html' })).status).toBe(422);
      expect((await intent(owner, w, { kind: 'DOCUMENT', mimeType: 'image/webp' })).status).toBe(422);
      expect((await intent(owner, w, { sizeBytes: 10 * 1024 * 1024 + 1 })).body.error.code).toBe('FILE_TOO_LARGE');
      expect((await intent(owner, w, { sizeBytes: 104_857_601, kind: 'VIDEO', mimeType: 'video/mp4' })).status).toBe(400);
      for (const extra of [{ status: 'APPROVED' }, { objectKey: 'public/x.png' }, { public: true }, { approvedObjectKey: 'x' }]) {
        expect((await intent(owner, w, extra)).status).toBe(400);
      }
      const otherRegion = await createMerchantWorld(t.db);
      const mismatch = await intent(owner, w, { regionId: otherRegion.regionId });
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.error.code).toBe('REGION_MISMATCH');

      const stranger = await t.client().actAs(otherRegion.owner.id);
      expect((await intent(stranger, w)).status).toBe(404);
      const staffUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staffUser.id, role: 'STAFF', allBranches: true });
      expect((await intent(await t.client().actAs(staffUser.id), w)).status).toBe(403);
      const anon = await t.client().asGuest();
      expect((await intent(anon, w)).status).toBe(401);

      // Personal (no business) uploads: images only, owned by the uploader.
      const personal = await owner.post('/v1/media/upload-intents', { regionId: w.regionId, kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: 10, filename: 'me.jpg' }, { idempotencyKey: true });
      expect(personal.status).toBe(201);
      const prow = await t.db.one(`SELECT object_key, business_id FROM media_assets WHERE id = $1`, [personal.body.data.assetId]);
      expect(prow).toEqual({ object_key: `originals/u-${w.owner.id}/${personal.body.data.assetId}`, business_id: null });
      const doc = await owner.post('/v1/media/upload-intents', { regionId: w.regionId, kind: 'DOCUMENT', mimeType: 'application/pdf', sizeBytes: 10, filename: 'id.pdf' }, { idempotencyKey: true });
      expect(doc.body.error.code).toBe('BUSINESS_REQUIRED');
    });
  });

  describe('signed upload transport', () => {
    it('binds the PUT to its signature, content type, size and the open upload window', async () => {
      const { w, owner } = await merchant();
      const png = makePng();
      const i = (await intent(owner, w, { sizeBytes: png.length })).body.data;
      const token = pathOf(i.uploadUrl).split('/').pop()!;
      const [body, sig] = token.split('.');

      const forgedSig = `${body}.${sig.slice(0, -2)}${sig.endsWith('AA') ? 'BB' : 'AA'}`;
      expect((await putBytes(`http://x/v1/media/objects/upload/${forgedSig}`, png, 'image/png')).status).toBe(403);
      const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      const bigger = Buffer.from(JSON.stringify({ ...payload, m: 999_999_999 })).toString('base64url');
      const tampered = await putBytes(`http://x/v1/media/objects/upload/${bigger}.${sig}`, png, 'image/png');
      expect(tampered.status).toBe(403);
      expect(tampered.body.error.code).toBe('MEDIA_SIGNATURE_INVALID');

      expect((await putBytes(i.uploadUrl, png, 'image/jpeg')).status).toBe(415);
      const tooBig = await putBytes(i.uploadUrl, Buffer.concat([png, Buffer.alloc(10)]), 'image/png');
      expect(tooBig.status).toBe(413);
      expect(await storage.stat(`originals/b-${w.businessId}/${i.assetId}`)).toBeNull();

      const expired = local.createUploadTarget({
        assetId: i.assetId,
        objectKey: `originals/b-${w.businessId}/${i.assetId}`,
        contentType: 'image/png',
        maxBytes: png.length,
        expiresAt: new Date(Date.now() - 1000),
      });
      const late = await putBytes(expired.url, png, 'image/png');
      expect(late.status).toBe(410);
      expect(late.body.error.code).toBe('MEDIA_LINK_EXPIRED');

      // Completing before any bytes arrived is a retryable conflict.
      const early = await owner.post(`/v1/media/${i.assetId}/complete`, undefined, { idempotencyKey: true });
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('UPLOAD_MISSING');

      expect((await putBytes(i.uploadUrl, png, 'image/png')).status).toBe(204);
      const done = await owner.post(`/v1/media/${i.assetId}/complete`, undefined, { idempotencyKey: true });
      expect(done.body.data.status).toBe('APPROVED');
      // Content cannot be swapped after inspection, even with a still-valid URL.
      const swap = await putBytes(i.uploadUrl, makePng({ width: 3 }).subarray(0, png.length), 'image/png');
      expect(swap.status).toBe(409);
      expect(swap.body.error.code).toBe('UPLOAD_CLOSED');
    });

    it('only the uploader can complete; other tenants cannot see the asset', async () => {
      const { w, owner } = await merchant();
      const png = makePng();
      const i = (await intent(owner, w, { sizeBytes: png.length })).body.data;
      await putBytes(i.uploadUrl, png, 'image/png');
      const other = await createMerchantWorld(t.db, { regionId: w.regionId });
      const stranger = await t.client().actAs(other.owner.id);
      expect((await stranger.post(`/v1/media/${i.assetId}/complete`, undefined, { idempotencyKey: true })).status).toBe(404);
      expect((await stranger.get(`/v1/media/${i.assetId}`)).status).toBe(404);
      expect((await stranger.get(`/v1/media/${i.assetId}/private-link`)).status).toBe(404);
      const managerUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: managerUser.id, role: 'MANAGER', permissions: ['media.upload'], allBranches: true });
      const manager = await t.client().actAs(managerUser.id);
      expect((await manager.post(`/v1/media/${i.assetId}/complete`, undefined, { idempotencyKey: true })).status).toBe(404);
      expect((await manager.get(`/v1/media/${i.assetId}`)).body.data).toEqual({ id: i.assetId, status: 'PENDING_UPLOAD', kind: 'IMAGE' });
    });
  });

  describe('inspection and publication (T-043)', () => {
    it('publishes a metadata-free derivative of an image while the original stays private', async () => {
      const { w, owner } = await merchant();
      const png = makePng({ width: 4, height: 3, text: PLANTED_GPS, trailing: Buffer.from('<script>polyglot()</script>') });
      const { assetId, result } = await upload(owner, w, png, { mimeType: 'image/png', altText: { en: 'Fresh dates' } });
      expect(result).toEqual({ id: assetId, status: 'APPROVED', kind: 'IMAGE', publicUrl: expect.stringMatching(new RegExp(`/v1/media/objects/public/${assetId}/[0-9a-f]{32}\\.png$`)) });
      const pub = await getBinary(pathOf(result.publicUrl));
      expect(pub.status).toBe(200);
      expect(pub.headers['content-type']).toBe('image/png');
      expect(pub.headers['cache-control']).toBe('public, max-age=300');
      expect(pub.headers['x-content-type-options']).toBe('nosniff');
      expect(has(pub.body, PLANTED_GPS)).toBe(false);
      expect(has(pub.body, 'polyglot')).toBe(false);
      const row = await t.db.one(`SELECT width, height, content_sha256, object_key, approved_object_key FROM media_assets WHERE id = $1`, [assetId]);
      expect(row).toMatchObject({ width: 4, height: 3, content_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
      expect(row.approved_object_key).not.toBe(row.object_key);
      // The original is not reachable through the public route.
      expect((await getBinary(`/v1/media/objects/public/${assetId}/${'0'.repeat(32)}.png`)).status).toBe(404);
      expect((await getBinary(`/v1/media/objects/${row.object_key}`)).status).toBe(404);
      // The owner can still open the untouched original through a short-lived private link.
      const link = await owner.get(`/v1/media/${assetId}/private-link`);
      expect(link.status).toBe(200);
      const original = await getBinary(pathOf(link.body.data.url));
      expect(original.status).toBe(200);
      expect(original.headers['cache-control']).toBe('private, no-store');
      expect(Buffer.compare(original.body, png)).toBe(0);
    });

    it('strips EXIF/GPS from JPEG derivatives and records dimensions', async () => {
      const { w, owner } = await merchant();
      const jpeg = makeJpeg({ width: 800, height: 600, orientation: 6, gps: true });
      const { assetId, result } = await upload(owner, w, jpeg, { mimeType: 'image/jpeg' });
      expect(result.status).toBe('APPROVED');
      const pub = await getBinary(pathOf(result.publicUrl));
      expect(has(jpeg, PLANTED_GPS)).toBe(true);
      expect(has(pub.body, PLANTED_GPS)).toBe(false);
      expect(await t.db.one(`SELECT width, height FROM media_assets WHERE id = $1`, [assetId])).toEqual({ width: 800, height: 600 });
    });

    it('quarantines disguised files and rejects size/structure violations; none become public', async () => {
      const { w, owner } = await merchant();
      const cases: Array<{ bytes: Buffer; mimeType: string; declaredSize?: number; kind?: string; status: string; code: string }> = [
        { bytes: Buffer.from('<html><script>alert(1)</script></html>'), mimeType: 'image/png', status: 'QUARANTINED', code: 'CONTENT_TYPE_MISMATCH' },
        { bytes: makePng(), mimeType: 'image/jpeg', status: 'QUARANTINED', code: 'CONTENT_TYPE_MISMATCH' },
        { bytes: Buffer.from('MZ\x90\x00 executable'), mimeType: 'image/webp', status: 'QUARANTINED', code: 'CONTENT_TYPE_MISMATCH' },
        { bytes: Buffer.from('plain text pretending'), mimeType: 'image/png', status: 'QUARANTINED', code: 'UNRECOGNIZED_CONTENT' },
        { bytes: makePng(), mimeType: 'image/png', declaredSize: makePng().length + 50, status: 'REJECTED', code: 'SIZE_MISMATCH' },
        { bytes: makePng({ corruptCrc: true }), mimeType: 'image/png', status: 'REJECTED', code: 'INVALID_IMAGE' },
        { bytes: makePng({ width: 20_000, height: 10 }), mimeType: 'image/png', status: 'REJECTED', code: 'DIMENSIONS_OUT_OF_RANGE' },
        { bytes: makeMp4(), mimeType: 'application/pdf', kind: 'DOCUMENT', status: 'QUARANTINED', code: 'CONTENT_TYPE_MISMATCH' },
        { bytes: makePdf({ javascript: true }), mimeType: 'application/pdf', kind: 'DOCUMENT', status: 'QUARANTINED', code: 'ACTIVE_CONTENT' },
      ];
      for (const c of cases) {
        const { assetId, result } = await upload(owner, w, c.bytes, { mimeType: c.mimeType, declaredSize: c.declaredSize, kind: c.kind });
        expect([c.code, result.status]).toEqual([c.code, c.status]);
        expect(result.reason).toMatch(new RegExp(`^${c.code}:`));
        expect(result.publicUrl).toBeUndefined();
        const row = await t.db.one(`SELECT approved_object_key FROM media_assets WHERE id = $1`, [assetId]);
        expect(row.approved_object_key).toBeNull();
        expect((await owner.get(`/v1/media/${assetId}/private-link`)).status).toBe(409);
        const attach = await owner.post(
          `/v1/businesses/${w.businessId}/products`,
          { name: { en: 'Dates' }, category: 'DATES', mediaIds: [assetId] },
          { idempotencyKey: true },
        );
        expect(attach.status).toBe(422);
      }
      // A repeated completion with a new key does not re-run anything.
      const again = await owner.post(`/v1/media/${(await t.db.one(`SELECT id FROM media_assets WHERE status = 'QUARANTINED' AND business_id = $1 LIMIT 1`, [w.businessId])).id}/complete`, undefined, { idempotencyKey: true });
      expect(again.body.data.status).toBe('QUARANTINED');
    });
  });

  describe('private evidence', () => {
    it('documents are never public; links go only to the owner business or an assigned reviewer, and are audited', async () => {
      const { w, owner } = await merchant();
      const pdf = makePdf();
      const { assetId, result } = await upload(owner, w, pdf, { kind: 'DOCUMENT', mimeType: 'application/pdf' });
      expect(result).toEqual({ id: assetId, status: 'APPROVED', kind: 'DOCUMENT' });
      expect((await t.db.one(`SELECT approved_object_key FROM media_assets WHERE id = $1`, [assetId])).approved_object_key).toBeNull();
      await expect(t.db.exec(`UPDATE media_assets SET approved_object_key = $2 WHERE id = $1`, [assetId, `public/${assetId}/${'a'.repeat(32)}.png`])).rejects.toThrow();

      const ownerLink = await owner.get(`/v1/media/${assetId}/private-link`);
      expect(ownerLink.status).toBe(200);
      expect(ownerLink.headers['cache-control']).toBe('no-store');
      expect(new Date(ownerLink.body.data.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000);
      const file = await getBinary(pathOf(ownerLink.body.data.url));
      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toBe(`attachment; filename="${assetId}.pdf"`);
      expect(Buffer.compare(file.body, pdf)).toBe(0);

      const reviewerUser = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: reviewerUser.id, role: 'REVIEWER' });
      const reviewer = await t.client().actAs(reviewerUser.id);
      expect((await reviewer.get(`/v1/media/${assetId}`)).body.data.status).toBe('APPROVED');
      const reviewerLink = await reviewer.get(`/v1/media/${assetId}/private-link`);
      expect(reviewerLink.status).toBe(200);

      const elsewhere = await createMerchantWorld(t.db);
      const otherReviewerUser = await createUser(t.db);
      await addRegionMember(t.db, { regionId: elsewhere.regionId, userId: otherReviewerUser.id, role: 'REVIEWER' });
      const otherReviewer = await t.client().actAs(otherReviewerUser.id);
      expect((await otherReviewer.get(`/v1/media/${assetId}/private-link`)).status).toBe(404);
      const analystUser = await createUser(t.db);
      await addRegionMember(t.db, { regionId: w.regionId, userId: analystUser.id, role: 'ANALYST' });
      expect((await (await t.client().actAs(analystUser.id)).get(`/v1/media/${assetId}/private-link`)).status).toBe(404);
      const staffUser = await createUser(t.db);
      await addMember(t.db, { businessId: w.businessId, userId: staffUser.id, role: 'STAFF', allBranches: true });
      expect((await (await t.client().actAs(staffUser.id)).get(`/v1/media/${assetId}/private-link`)).status).toBe(404);

      const audits = await t.db.query(
        `SELECT actor_user_id, reason, business_id, region_id FROM audit_events WHERE action = 'media.private_link.issued' AND resource_id = $1 ORDER BY occurred_at`,
        [assetId],
      );
      expect(audits).toEqual([
        { actor_user_id: w.owner.id, reason: 'BUSINESS_OWNER', business_id: w.businessId, region_id: w.regionId },
        { actor_user_id: reviewerUser.id, reason: 'VERIFICATION_REVIEW', business_id: w.businessId, region_id: w.regionId },
      ]);

      // Links are bound to their signature and expiry; a later quarantine revokes outstanding links.
      const token = pathOf(reviewerLink.body.data.url).split('/').pop()!;
      expect((await getBinary(`/v1/media/objects/private/${token}x`)).status).toBe(403);
      expect((await putBytes(`http://x/v1/media/objects/upload/${token}`, pdf, 'application/pdf')).status).toBe(403);
      const stale = local.createReadLink({ assetId, objectKey: `originals/b-${w.businessId}/${assetId}`, contentType: 'application/pdf', expiresAt: new Date(Date.now() - 1) });
      expect((await getBinary(pathOf(stale)).then((r) => r.status))).toBe(410);
      await t.db.exec(`UPDATE media_assets SET status = 'QUARANTINED' WHERE id = $1`, [assetId]);
      expect((await getBinary(pathOf(reviewerLink.body.data.url))).status).toBe(404);
    });
  });

  describe('video processing (P1 bounded job)', () => {
    it('validates container and duration in the worker and publishes a metadata-blanked copy (no transcoding)', async () => {
      const { w, owner } = await merchant();
      const mp4 = makeMp4({ durationSeconds: 9.2, gps: true });
      const { assetId, result } = await upload(owner, w, mp4, { kind: 'VIDEO', mimeType: 'video/mp4' });
      expect(result).toEqual({ id: assetId, status: 'PROCESSING', kind: 'VIDEO' });
      expect(await t.jobs.runNow(MEDIA_PROCESS_JOB)).toBe(true);
      const status = await owner.get(`/v1/media/${assetId}`);
      expect(status.body.data.status).toBe('APPROVED');
      const pub = await getBinary(pathOf(status.body.data.publicUrl));
      expect(pub.status).toBe(200);
      expect(pub.headers['content-type']).toBe('video/mp4');
      expect(pub.body.length).toBe(mp4.length); // same layout: media offsets remain valid
      expect(has(mp4, PLANTED_GPS)).toBe(true);
      expect(has(pub.body, PLANTED_GPS)).toBe(false);
      expect((await t.db.one(`SELECT duration_seconds FROM media_assets WHERE id = $1`, [assetId])).duration_seconds).toBe(10);

      const long = await upload(owner, w, makeMp4({ durationSeconds: 61 }), { kind: 'VIDEO', mimeType: 'video/mp4' });
      await t.jobs.runNow(MEDIA_PROCESS_JOB);
      const longStatus = (await owner.get(`/v1/media/${long.assetId}`)).body.data;
      expect(longStatus).toMatchObject({ status: 'REJECTED', reason: expect.stringMatching(/^DURATION_EXCEEDED/) });
      expect(longStatus.publicUrl).toBeUndefined();
    });

    it('a failed processing run stays PROCESSING and retries; repeated failure ends REJECTED without publishing', async () => {
      const { w, owner } = await merchant();
      const a = await upload(owner, w, makeMp4({ durationSeconds: 5 }), { kind: 'VIDEO', mimeType: 'video/mp4' });
      const write = jest.spyOn(storage, 'write').mockRejectedValueOnce(new Error('disk full'));
      await t.jobs.runNow(MEDIA_PROCESS_JOB);
      expect(write).toHaveBeenCalledTimes(1);
      const failed = await t.db.one(`SELECT status, processing_attempts, processing_error, next_processing_at > now() AS backoff FROM media_assets WHERE id = $1`, [a.assetId]);
      expect(failed).toEqual({ status: 'PROCESSING', processing_attempts: 1, processing_error: 'disk full', backoff: true });
      await t.jobs.runNow(MEDIA_PROCESS_JOB); // still backing off: nothing happens
      expect((await t.db.one(`SELECT status FROM media_assets WHERE id = $1`, [a.assetId])).status).toBe('PROCESSING');
      await t.db.exec(`UPDATE media_assets SET next_processing_at = now() WHERE id = $1`, [a.assetId]);
      await t.jobs.runNow(MEDIA_PROCESS_JOB);
      expect((await owner.get(`/v1/media/${a.assetId}`)).body.data.status).toBe('APPROVED');

      const b = await upload(owner, w, makeMp4({ durationSeconds: 5 }), { kind: 'VIDEO', mimeType: 'video/mp4' });
      jest.spyOn(storage, 'write').mockRejectedValue(new Error('storage offline'));
      for (let i = 0; i < 5; i++) {
        await t.db.exec(`UPDATE media_assets SET next_processing_at = now() WHERE id = $1 AND status = 'PROCESSING'`, [b.assetId]);
        await t.jobs.runNow(MEDIA_PROCESS_JOB);
      }
      const final = await t.db.one(`SELECT status, status_reason, processing_attempts, approved_object_key FROM media_assets WHERE id = $1`, [b.assetId]);
      expect(final).toMatchObject({ status: 'REJECTED', processing_attempts: 5, approved_object_key: null });
      expect(final.status_reason).toMatch(/^PROCESSING_FAILED/);
    });
  });

  it('closes abandoned upload intents and deletes their uninspected bytes', async () => {
    const { w, owner } = await merchant();
    const png = makePng();
    const i = (await intent(owner, w, { sizeBytes: png.length })).body.data;
    await putBytes(i.uploadUrl, png, 'image/png');
    const key = `originals/b-${w.businessId}/${i.assetId}`;
    expect(await storage.stat(key)).toEqual({ size: png.length });
    await t.db.exec(`UPDATE media_assets SET upload_expires_at = now() - interval '2 hours' WHERE id = $1`, [i.assetId]);
    await t.jobs.runNow(MEDIA_EXPIRE_UPLOADS_JOB);
    expect((await owner.get(`/v1/media/${i.assetId}`)).body.data).toMatchObject({ status: 'REJECTED', reason: expect.stringMatching(/^UPLOAD_EXPIRED/) });
    expect(await storage.stat(key)).toBeNull();
  });
});
