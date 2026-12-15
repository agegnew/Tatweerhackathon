import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor, requireUserId } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { sniffContent } from '../../core/storage/inspection';
import { LocalMediaStorage, SignedObjectGrant } from '../../core/storage/local-media-storage';
import { MediaStorage } from '../../core/storage/media-storage';
import { isPublicObjectKey, originalObjectKey } from '../../core/storage/object-keys';
import { AccessService, isUuid } from '../memberships/access.service';
import { MediaProcessor } from './media-processor.service';
import { MEDIA_POLICY, MediaKind, MediaStatus, PRIVATE_LINK_TTL_SECONDS, UPLOAD_INTENT_TTL_SECONDS } from './media.policy';

export interface UploadInputDto {
  businessId?: string;
  regionId: string;
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  filename: string;
  altText?: { en: string; ar?: string };
}

export interface UploadIntentDto {
  assetId: string;
  uploadUrl: string;
  requiredHeaders: Record<string, string>;
  expiresAt: string;
}

export interface MediaAssetDto {
  id: string;
  status: MediaStatus;
  kind: MediaKind;
  publicUrl?: string;
  reason?: string;
}

/** OpenAPI PublicMedia. `altText` is null when the uploader gave none; callers supply a contextual fallback. */
export interface PublicMediaDto {
  id: string;
  kind: 'IMAGE' | 'VIDEO';
  url: string;
  altText: { en: string; ar?: string } | null;
  durationSeconds?: number;
}

/**
 * Media assets (BE-008). Ownership: an asset belongs to the uploading business (or, for a personal image,
 * to the uploading user). Publication eligibility lives here, not in storage: only an APPROVED IMAGE/VIDEO
 * with a server-made derivative can be attached or shown publicly, and no request field can change status.
 * Exported for other features: `requireAttachable`, `publicMedia`, `requireEvidence`.
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly storage: MediaStorage,
    private readonly localStorage: LocalMediaStorage,
    private readonly processor: MediaProcessor,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  // ----------------------------------------------------------------------------------------------- intents

  async createUploadIntent(actor: Actor, input: UploadInputDto): Promise<UploadIntentDto> {
    const userId = requireUserId(actor);
    const policy = MEDIA_POLICY[input.kind];
    if (!policy.mimes.includes(input.mimeType)) {
      throw Errors.unprocessable('UNSUPPORTED_MEDIA_TYPE', `${input.kind} uploads must be one of: ${policy.mimes.join(', ')}`, [
        { field: 'mimeType', allowed: [...policy.mimes] },
      ]);
    }
    if (input.sizeBytes > policy.maxBytes) {
      throw Errors.unprocessable('FILE_TOO_LARGE', `${input.kind} uploads are limited to ${policy.maxBytes} bytes`, [
        { field: 'sizeBytes', maxBytes: policy.maxBytes },
      ]);
    }

    let businessId: string | null = null;
    if (input.businessId) {
      const access = await this.access.requireBusiness(actor, input.businessId, 'media.upload');
      if (access.businessStatus === 'ARCHIVED') throw Errors.unprocessable('BUSINESS_NOT_OPERATIONAL', 'Archived businesses cannot upload media');
      if (access.regionId !== input.regionId) {
        throw Errors.unprocessable('REGION_MISMATCH', 'regionId must be the region of the business', [{ field: 'regionId' }]);
      }
      businessId = access.businessId;
    } else {
      // Personal uploads (no business) are limited to images and can never be attached to a business listing.
      if (input.kind !== 'IMAGE') {
        throw Errors.unprocessable('BUSINESS_REQUIRED', 'Video and document uploads must belong to a business', [{ field: 'businessId' }]);
      }
      const region = await this.db.maybeOne(`SELECT id FROM regions WHERE id = $1 AND status = 'ACTIVE'`, [input.regionId]);
      if (!region) throw Errors.notFound('Region not found');
    }
    this.limiter.consume('media-upload-intent', userId, 60, 3600);

    const assetId = randomUUID();
    const objectKey = originalObjectKey(businessId ? { businessId } : { userId }, assetId);
    const expiresAt = new Date(Date.now() + UPLOAD_INTENT_TTL_SECONDS * 1000);
    await this.db.exec(
      `INSERT INTO media_assets(id, business_id, region_id, uploaded_by, kind, object_key, mime_type, size_bytes, status,
                                alt_text_en, alt_text_ar, upload_expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING_UPLOAD',$9,$10,$11)`,
      [
        assetId,
        businessId,
        input.regionId,
        userId,
        input.kind,
        objectKey,
        input.mimeType,
        input.sizeBytes,
        input.altText?.en ?? null,
        input.altText?.ar || null,
        expiresAt,
      ],
    );
    const target = this.storage.createUploadTarget({
      assetId,
      objectKey,
      contentType: input.mimeType,
      maxBytes: input.sizeBytes,
      expiresAt,
    });
    return { assetId, uploadUrl: target.url, requiredHeaders: target.headers, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Local adapter upload sink. The signed grant authorizes the write; the bytes land in a staging file and
   * are published to the private original key only while the asset is still PENDING_UPLOAD (checked under
   * the asset row lock), so content cannot be swapped after inspection.
   */
  async acceptLocalUpload(grant: SignedObjectGrant, source: Readable): Promise<void> {
    const open = await this.db.maybeOne(`SELECT id FROM media_assets WHERE id = $1 AND object_key = $2 AND status = 'PENDING_UPLOAD'`, [
      grant.assetId,
      grant.objectKey,
    ]);
    if (!open) throw Errors.conflict('UPLOAD_CLOSED', 'This upload is no longer accepting content');
    const staged = await this.localStorage.receive(grant.objectKey, source, grant.maxBytes ?? 0);
    try {
      await this.db.transaction(async () => {
        const row = await this.db.maybeOne(`SELECT status FROM media_assets WHERE id = $1 AND object_key = $2 FOR UPDATE`, [
          grant.assetId,
          grant.objectKey,
        ]);
        if (!row || row.status !== 'PENDING_UPLOAD') throw Errors.conflict('UPLOAD_CLOSED', 'This upload is no longer accepting content');
        await staged.commit();
      });
    } catch (err) {
      await staged.discard().catch(() => undefined);
      throw err;
    }
  }

  // ----------------------------------------------------------------------------------------------- completion

  /**
   * Validates the uploaded object (actual size and magic bytes against the declared type) and starts
   * processing. Images and documents are processed in the same transaction; videos go to the worker job.
   * Repeating the call after the asset left PENDING_UPLOAD returns the current state without side effects.
   */
  async completeUpload(actor: Actor, assetId: string): Promise<MediaAssetDto> {
    const userId = requireUserId(actor);
    if (!isUuid(assetId)) throw Errors.notFound();
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne(`SELECT * FROM media_assets WHERE id = $1 AND uploaded_by = $2 FOR UPDATE`, [assetId, userId]);
      if (!row) throw Errors.notFound();
      if (row.business_id) await this.access.requireBusiness(actor, row.business_id, 'media.upload');
      if (row.status !== 'PENDING_UPLOAD') return this.toDto(row);

      const info = await this.storage.stat(row.object_key);
      if (!info) throw Errors.conflict('UPLOAD_MISSING', 'Upload the file to the signed upload URL before completing');
      const verdict = await this.preInspect(row, info.size);
      if (verdict) {
        await this.db.exec(`UPDATE media_assets SET status = $2, status_reason = $3, updated_at = now() WHERE id = $1`, [
          row.id,
          verdict.status,
          verdict.reason,
        ]);
      } else {
        await this.db.exec(
          `UPDATE media_assets SET status = 'PROCESSING', next_processing_at = now(), updated_at = now() WHERE id = $1`,
          [row.id],
        );
        if (row.kind !== 'VIDEO') await this.processor.processOne(row.id);
      }
      return this.toDto(await this.db.one(`SELECT * FROM media_assets WHERE id = $1`, [row.id]));
    });
  }

  private async preInspect(row: Row, actualSize: number): Promise<{ status: 'REJECTED' | 'QUARANTINED'; reason: string } | null> {
    const policy = MEDIA_POLICY[row.kind as MediaKind];
    if (actualSize > policy.maxBytes) return { status: 'REJECTED', reason: 'FILE_TOO_LARGE: The file exceeds the size limit' };
    if (actualSize !== Number(row.size_bytes)) {
      return { status: 'REJECTED', reason: 'SIZE_MISMATCH: The uploaded size differs from the declared size' };
    }
    const head = await this.storage.read(row.object_key, { start: 0, end: Math.min(actualSize, 64 * 1024) });
    const detected = sniffContent(head);
    if (!detected) return { status: 'QUARANTINED', reason: 'UNRECOGNIZED_CONTENT: The file content is not a supported media format' };
    if (detected.mime !== row.mime_type) {
      return { status: 'QUARANTINED', reason: 'CONTENT_TYPE_MISMATCH: The file content does not match its declared type' };
    }
    return null;
  }

  // ----------------------------------------------------------------------------------------------- reads

  async getStatus(actor: Actor, assetId: string): Promise<MediaAssetDto> {
    const row = await this.loadVisible(actor, assetId, 'status');
    return this.toDto(row);
  }

  /** Short-lived signed link to the private original, for the owning business or an assigned regional reviewer. Audited. */
  async privateLink(actor: Actor, assetId: string): Promise<{ url: string; expiresAt: string }> {
    const userId = requireUserId(actor);
    if (!isUuid(assetId)) throw Errors.notFound();
    const row = await this.db.maybeOne(`SELECT * FROM media_assets WHERE id = $1`, [assetId]);
    if (!row) throw Errors.notFound();
    const purpose = await this.privateAccessPurpose(userId, row);
    if (!purpose) throw Errors.notFound();
    if (row.status !== 'APPROVED') {
      throw Errors.conflict('MEDIA_NOT_AVAILABLE', 'Only files that passed validation can be opened');
    }
    const expiresAt = new Date(Date.now() + PRIVATE_LINK_TTL_SECONDS * 1000);
    const url = this.storage.createReadLink({ assetId: row.id, objectKey: row.object_key, contentType: row.mime_type, expiresAt });
    await this.audit.record({
      action: 'media.private_link.issued',
      resourceType: 'media_asset',
      resourceId: row.id,
      actorUserId: userId,
      businessId: row.business_id,
      regionId: row.region_id,
      reason: purpose,
      detail: { kind: row.kind, purpose, expiresAt: expiresAt.toISOString() },
    });
    return { url, expiresAt: expiresAt.toISOString() };
  }

  /** Re-validates a private read grant against current state (a later quarantine revokes outstanding links). */
  async resolvePrivateObject(grant: SignedObjectGrant): Promise<{ objectKey: string; mimeType: string; kind: MediaKind; id: string }> {
    const row = await this.db.maybeOne(
      `SELECT id, object_key, mime_type, kind FROM media_assets WHERE id = $1 AND object_key = $2 AND status = 'APPROVED'`,
      [grant.assetId, grant.objectKey],
    );
    if (!row) throw Errors.notFound();
    return { objectKey: row.object_key, mimeType: row.mime_type, kind: row.kind, id: row.id };
  }

  /** Public derivative lookup: only APPROVED images/videos whose current derivative key matches exactly. */
  async resolvePublicObject(assetId: string, file: string): Promise<{ objectKey: string; mimeType: string }> {
    if (!isUuid(assetId) || !/^[0-9a-f]{32}\.(jpg|png|webp|mp4|mov)$/.test(file)) throw Errors.notFound();
    const key = `public/${assetId.toLowerCase()}/${file}`;
    if (!isPublicObjectKey(key)) throw Errors.notFound();
    const row = await this.db.maybeOne(
      `SELECT mime_type FROM media_assets WHERE id = $1 AND status = 'APPROVED' AND kind IN ('IMAGE','VIDEO') AND approved_object_key = $2`,
      [assetId, key],
    );
    if (!row) throw Errors.notFound();
    return { objectKey: key, mimeType: row.mime_type };
  }

  // ----------------------------------------------------------------------------------------------- exported

  /**
   * Throws 422 MEDIA_NOT_ATTACHABLE unless every asset is an APPROVED image/video of `businessId` with a
   * public derivative. The same error is used whether an id is unknown, another tenant's, private or
   * quarantined, so the response never confirms another business's asset.
   */
  async requireAttachable(businessId: string, assetIds: string[]): Promise<void> {
    const ids = [...new Set(assetIds)];
    if (!ids.length) return;
    const valid = ids.filter(isUuid);
    const rows = valid.length
      ? await this.db.query<{ id: string }>(
          `SELECT id FROM media_assets WHERE id = ANY($1::uuid[]) AND business_id = $2 AND status = 'APPROVED'
              AND kind IN ('IMAGE','VIDEO') AND approved_object_key IS NOT NULL`,
          [valid, businessId],
        )
      : [];
    const ok = new Set(rows.map((r) => r.id));
    const bad = ids.filter((id) => !ok.has(id));
    if (bad.length) {
      throw Errors.unprocessable(
        'MEDIA_NOT_ATTACHABLE',
        'Media must be an approved image or video uploaded by this business',
        bad.map((assetId) => ({ field: 'mediaIds', assetId })),
      );
    }
  }

  /**
   * Verification evidence check for the businesses workstream: every id must be an APPROVED (validated)
   * DOCUMENT or IMAGE asset of the business. Evidence is never public; reviewers read it via private links.
   */
  async requireEvidence(businessId: string, assetIds: string[]): Promise<void> {
    const ids = [...new Set(assetIds)].filter(isUuid);
    if (!ids.length) {
      throw Errors.unprocessable('EVIDENCE_NOT_AVAILABLE', 'Add at least one validated document before submitting for review', [
        { field: 'evidenceMediaIds', reason: 'REQUIRED' },
      ]);
    }
    const rows = await this.db.query<{ id: string }>(
      `SELECT id FROM media_assets WHERE id = ANY($1::uuid[]) AND business_id = $2 AND status = 'APPROVED' AND kind IN ('DOCUMENT','IMAGE')`,
      [ids, businessId],
    );
    const ok = new Set(rows.map((r) => r.id.toLowerCase()));
    const bad = [...new Set(assetIds)].filter((id) => !ok.has(id.toLowerCase()));
    if (bad.length) {
      // Same answer for unknown, foreign, unvalidated or still-processing ids: nothing about another tenant is confirmed.
      throw Errors.unprocessable(
        'EVIDENCE_NOT_AVAILABLE',
        'Evidence must be validated documents uploaded by this business',
        bad.map((assetId) => ({ field: 'evidenceMediaIds', assetId })),
      );
    }
  }

  /**
   * PublicMedia projections for currently publishable assets (others are silently omitted). With `businessId`, only
   * assets owned by that business are projected (a listing can never show another tenant's media).
   */
  async publicMedia(assetIds: string[], businessId?: string): Promise<Map<string, PublicMediaDto>> {
    const ids = [...new Set(assetIds)].filter(isUuid);
    const out = new Map<string, PublicMediaDto>();
    if (!ids.length || (businessId !== undefined && !isUuid(businessId))) return out;
    const rows = await this.db.query(
      `SELECT id, kind, approved_object_key, alt_text_en, alt_text_ar, duration_seconds FROM media_assets
        WHERE id = ANY($1::uuid[]) AND status = 'APPROVED' AND kind IN ('IMAGE','VIDEO') AND approved_object_key IS NOT NULL
          AND ($2::uuid IS NULL OR business_id = $2::uuid)`,
      [ids, businessId ?? null],
    );
    for (const r of rows) {
      const dto: PublicMediaDto = {
        id: r.id,
        kind: r.kind,
        url: this.storage.publicUrl(r.approved_object_key),
        altText: r.alt_text_en ? (r.alt_text_ar ? { en: r.alt_text_en, ar: r.alt_text_ar } : { en: r.alt_text_en }) : null,
      };
      if (r.kind === 'VIDEO' && r.duration_seconds) dto.durationSeconds = Math.min(60, r.duration_seconds);
      out.set(r.id, dto);
    }
    return out;
  }

  // ----------------------------------------------------------------------------------------------- helpers

  private async loadVisible(actor: Actor, assetId: string, mode: 'status'): Promise<Row> {
    const userId = requireUserId(actor);
    if (!isUuid(assetId)) throw Errors.notFound();
    const row = await this.db.maybeOne(`SELECT * FROM media_assets WHERE id = $1`, [assetId]);
    if (!row) throw Errors.notFound();
    if (await this.privateAccessPurpose(userId, row)) return row;
    if (mode === 'status') {
      const region = await this.access.loadRegionAccess(userId, row.region_id);
      if (region && (region.permissions.has('region.businesses.verify') || region.permissions.has('region.content.moderate'))) return row;
    }
    throw Errors.notFound();
  }

  /** OWNER (business media/verification permission, or the uploader of a personal asset) or REVIEWER (region verify). */
  private async privateAccessPurpose(userId: string, row: Row): Promise<'BUSINESS_OWNER' | 'VERIFICATION_REVIEW' | null> {
    if (row.business_id) {
      const access = await this.access.loadBusinessAccess(userId, row.business_id);
      if (access && (access.permissions.has('media.upload') || access.permissions.has('business.verification.read'))) return 'BUSINESS_OWNER';
    } else if (row.uploaded_by === userId) {
      return 'BUSINESS_OWNER';
    }
    const region = await this.access.loadRegionAccess(userId, row.region_id);
    if (region?.permissions.has('region.businesses.verify')) return 'VERIFICATION_REVIEW';
    return null;
  }

  private toDto(row: Row): MediaAssetDto {
    const dto: MediaAssetDto = { id: row.id, status: row.status, kind: row.kind };
    if (row.status === 'APPROVED' && row.approved_object_key && (row.kind === 'IMAGE' || row.kind === 'VIDEO')) {
      dto.publicUrl = this.storage.publicUrl(row.approved_object_key);
    }
    if (row.status_reason && (row.status === 'REJECTED' || row.status === 'QUARANTINED')) dto.reason = String(row.status_reason).slice(0, 1000);
    return dto;
  }
}
