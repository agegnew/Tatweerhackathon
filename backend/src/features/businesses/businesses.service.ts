import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { assertVersion } from '../../core/http/etag';
import { Actor, requireUserId } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { MediaService } from '../media/media.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { MembershipsService } from '../memberships/memberships.service';
import {
  BUSINESS_SELECT,
  BusinessDto,
  BusinessMediaDto,
  BusinessStatus,
  LocalizedText,
  PublicContact,
  toBusinessDto,
  toVerificationDto,
  VerificationDto,
} from './business.dto';

export interface BusinessCreateInput {
  regionId: string;
  name: LocalizedText;
  description?: LocalizedText;
  category: string;
  publicContact?: PublicContact;
  logoMediaId?: string;
  coverMediaId?: string;
}

export type BusinessPatchInput = Partial<Omit<BusinessCreateInput, 'regionId'>>;

export interface VerificationInput {
  evidenceMediaIds: string[];
  producerType: string;
  notes?: string;
}

/** Profile edits are allowed while drafting, after rejection and when verified (03 §6). */
const PROFILE_EDITABLE: ReadonlySet<BusinessStatus> = new Set(['DRAFT', 'REJECTED', 'VERIFIED']);
/** Statuses from which a (re)submission for review is allowed. */
const SUBMITTABLE: ReadonlySet<BusinessStatus> = new Set(['DRAFT', 'REJECTED']);

function slugBase(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return s || 'business';
}

/**
 * Merchant onboarding (BE-005). Owns businesses and business_verifications. A business is created as a
 * DRAFT together with its accountable OWNER membership; status and verification outcome change only
 * through explicit commands (submit here, decisions in BusinessLifecycleService), never via the profile.
 * Public reads expose VERIFIED businesses only, through the public `Business` projection.
 */
@Injectable()
export class BusinessesService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly memberships: MembershipsService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
    private readonly media: MediaService,
  ) {}

  async create(actor: Actor, input: BusinessCreateInput): Promise<BusinessDto> {
    const userId = requireUserId(actor);
    this.limiter.consume('business-create', userId, 10, 3600);
    return this.db.transaction(async () => {
      const region = await this.db.maybeOne(`SELECT id FROM regions WHERE id = $1 AND status = 'ACTIVE'`, [input.regionId]);
      if (!region) throw Errors.unprocessable('INVALID_REGION', 'The selected region is not available', [{ field: 'regionId' }]);
      // Logo and cover must be approved images/videos of THIS business; a business being created owns none yet
      // (uploads need the business id), so any id here is someone else's or unknown. Set them after uploading.
      const preset = (['logoMediaId', 'coverMediaId'] as const).filter((f) => input[f]);
      if (preset.length) {
        throw Errors.unprocessable(
          'MEDIA_NOT_ATTACHABLE',
          'Media must be an approved image or video uploaded by this business',
          preset.map((field) => ({ field, assetId: input[field] })),
        );
      }
      const base = slugBase(input.name.en);
      let id: string | null = null;
      for (let attempt = 0; attempt < 5 && !id; attempt++) {
        const row = await this.db.maybeOne<{ id: string }>(
          `INSERT INTO businesses(region_id, owner_user_id, slug, name_en, name_ar, description_en, description_ar, category,
                                  public_contact, logo_media_id, cover_media_id, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'DRAFT')
           ON CONFLICT (slug) DO NOTHING RETURNING id`,
          [
            input.regionId,
            userId,
            `${base}-${randomBytes(3).toString('hex')}`,
            input.name.en,
            input.name.ar || null,
            input.description?.en ?? '',
            input.description?.ar || null,
            input.category,
            JSON.stringify(input.publicContact ?? {}),
            input.logoMediaId ?? null,
            input.coverMediaId ?? null,
          ],
        );
        id = row?.id ?? null;
      }
      if (!id) throw Errors.conflict('SLUG_UNAVAILABLE', 'Could not allocate a unique business address; retry');
      await this.memberships.createOwnerMembership(id, userId);
      await this.audit.record({
        action: 'business.created',
        resourceType: 'business',
        resourceId: id,
        businessId: id,
        regionId: input.regionId,
        detail: { category: input.category },
      });
      return this.loadView(id);
    });
  }

  /** Internal load (any status). Callers must have authorized access first. */
  async load(businessId: string): Promise<BusinessDto> {
    const row = await this.db.maybeOne(`${BUSINESS_SELECT} WHERE b.id = $1`, [businessId]);
    if (!row) throw Errors.notFound('Business not found');
    return toBusinessDto(row);
  }

  async loadMany(businessIds: string[]): Promise<Map<string, BusinessDto>> {
    if (!businessIds.length) return new Map();
    const rows = await this.db.query(`${BUSINESS_SELECT} WHERE b.id = ANY($1::uuid[])`, [[...new Set(businessIds)]]);
    return new Map(rows.map((r) => [r.id as string, toBusinessDto(r)]));
  }

  /**
   * Storefront/management view: the Business plus its approved logo and cover (`null` when unset or not publishable).
   * Callers must have authorized access first.
   */
  async loadView(businessId: string): Promise<BusinessDto> {
    const row = await this.db.maybeOne(`${BUSINESS_SELECT} WHERE b.id = $1`, [businessId]);
    if (!row) throw Errors.notFound('Business not found');
    return this.withMedia(row);
  }

  /** getBusiness: approved storefront only. Non-verified businesses are indistinguishable from missing ones. */
  async getPublic(businessId: string): Promise<BusinessDto> {
    const row = await this.db.maybeOne(`${BUSINESS_SELECT} WHERE b.id = $1 AND b.status = 'VERIFIED'`, [businessId]);
    if (!row) throw Errors.notFound('Business not found');
    return this.withMedia(row);
  }

  /** Adds `logo`/`cover`: only APPROVED image/video derivatives owned by the same business are ever projected. */
  private async withMedia(row: Row): Promise<BusinessDto> {
    const dto = toBusinessDto(row);
    const ids = [row.logo_media_id, row.cover_media_id].filter((id): id is string => typeof id === 'string');
    const media = await this.media.publicMedia(ids, dto.id);
    const project = (id: unknown): BusinessMediaDto | null => {
      const m = typeof id === 'string' ? media.get(id) : undefined;
      if (!m) return null;
      const out: BusinessMediaDto = { id: m.id, kind: m.kind, url: m.url, altText: m.altText ?? dto.name };
      if (m.durationSeconds) out.durationSeconds = m.durationSeconds;
      return out;
    };
    dto.logo = project(row.logo_media_id);
    dto.cover = project(row.cover_media_id);
    return dto;
  }

  /** 422 MEDIA_NOT_ATTACHABLE unless every given id is an approved image/video uploaded by this business. */
  private async requireOwnMedia(businessId: string, ids: Array<string | undefined>): Promise<void> {
    const given = ids.filter((id): id is string => !!id);
    if (given.length) await this.media.requireAttachable(businessId, given);
  }

  /**
   * For other features: the public identity of a business only while it is VERIFIED (discoverable and
   * sellable, BR-008). Returns null for drafts, pending, rejected, suspended and archived businesses.
   */
  async findPublicBusiness(businessId: string): Promise<{ id: string; regionId: string } | null> {
    if (!isUuid(businessId)) return null;
    const row = await this.db.maybeOne(`SELECT id, region_id FROM businesses WHERE id = $1 AND status = 'VERIFIED'`, [businessId]);
    return row ? { id: row.id, regionId: row.region_id } : null;
  }

  /** Whether the business (any status) belongs to the region — for region-scoped administrative services. */
  async isInRegion(businessId: string, regionId: string): Promise<boolean> {
    if (!isUuid(businessId) || !isUuid(regionId)) return false;
    return !!(await this.db.maybeOne(`SELECT 1 FROM businesses WHERE id = $1 AND region_id = $2`, [businessId, regionId]));
  }

  async getManaged(actor: Actor, businessId: string): Promise<BusinessDto> {
    await this.access.requireBusiness(actor, businessId, 'business.read');
    return this.loadView(businessId);
  }

  async update(actor: Actor, businessId: string, expectedVersion: number, patch: BusinessPatchInput): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'business.profile.write');
      const row = await this.db.one(`SELECT * FROM businesses WHERE id = $1 FOR UPDATE`, [businessId]);
      assertVersion(expectedVersion, row.version);
      if (!PROFILE_EDITABLE.has(row.status)) {
        throw Errors.conflict('BUSINESS_NOT_EDITABLE', `The profile cannot be edited while the business is ${row.status}`);
      }
      const next: Row = {
        name_en: patch.name?.en ?? row.name_en,
        name_ar: patch.name ? patch.name.ar || null : row.name_ar,
        description_en: patch.description ? patch.description.en : row.description_en,
        description_ar: patch.description ? patch.description.ar || null : row.description_ar,
        category: patch.category ?? row.category,
        public_contact: patch.publicContact ?? row.public_contact,
        logo_media_id: patch.logoMediaId ?? row.logo_media_id,
        cover_media_id: patch.coverMediaId ?? row.cover_media_id,
      };
      const changed = Object.keys(next).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(row[k]));
      if (!changed.length) return this.loadView(businessId);
      // A newly chosen logo/cover must be an approved image/video of this business (unchanged ids are not re-checked).
      await this.requireOwnMedia(businessId, [
        next.logo_media_id !== row.logo_media_id ? next.logo_media_id : undefined,
        next.cover_media_id !== row.cover_media_id ? next.cover_media_id : undefined,
      ]);
      await this.db.exec(
        `UPDATE businesses SET name_en=$2, name_ar=$3, description_en=$4, description_ar=$5, category=$6, public_contact=$7,
                logo_media_id=$8, cover_media_id=$9, version = version + 1, updated_at = now()
          WHERE id = $1`,
        [
          businessId,
          next.name_en,
          next.name_ar,
          next.description_en,
          next.description_ar,
          next.category,
          JSON.stringify(next.public_contact),
          next.logo_media_id,
          next.cover_media_id,
        ],
      );
      await this.audit.record({
        action: 'business.profile.updated',
        resourceType: 'business',
        resourceId: businessId,
        businessId,
        regionId: access.regionId,
        detail: { fields: changed, fromVersion: row.version },
      });
      return this.loadView(businessId);
    });
  }

  /** DRAFT/REJECTED → PENDING_REVIEW with a new versioned, private evidence submission. */
  async submitVerification(actor: Actor, businessId: string, input: VerificationInput): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'business.verification.submit');
      const row = await this.db.one(`SELECT id, status, verification_version FROM businesses WHERE id = $1 FOR UPDATE`, [businessId]);
      if (!SUBMITTABLE.has(row.status)) {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `A business that is ${row.status} cannot be submitted for verification`);
      }
      const submissionVersion = row.verification_version + 1;
      const evidence = [...new Set(input.evidenceMediaIds)];
      // At least one validated document or photo uploaded by this business (422 EVIDENCE_NOT_AVAILABLE otherwise).
      await this.media.requireEvidence(businessId, evidence);
      const v = await this.db.one<{ id: string }>(
        `INSERT INTO business_verifications(business_id, submitted_by, evidence_refs, status, submission_version, producer_type, notes)
         VALUES ($1,$2,$3,'SUBMITTED',$4,$5,$6) RETURNING id`,
        [businessId, access.userId, JSON.stringify(evidence), submissionVersion, input.producerType, input.notes ?? null],
      );
      await this.db.exec(
        `UPDATE businesses SET status = 'PENDING_REVIEW', verification_version = $2, version = version + 1, updated_at = now() WHERE id = $1`,
        [businessId, submissionVersion],
      );
      await this.audit.record({
        action: 'business.verification.submitted',
        resourceType: 'business_verification',
        resourceId: v.id,
        businessId,
        regionId: access.regionId,
        detail: { submissionVersion, evidenceCount: evidence.length, fromStatus: row.status },
      });
      return this.loadView(businessId);
    });
  }

  async listOwnVerifications(actor: Actor, businessId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireBusiness(actor, businessId, 'business.verification.read');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT v.*, ${cursorAtSql('v.created_at')} AS cursor_at FROM business_verifications v
        WHERE v.business_id = $1 AND ($2::timestamptz IS NULL OR (v.created_at, v.id) < ($2::timestamptz, $3::uuid))
        ORDER BY v.created_at DESC, v.id DESC LIMIT $4`,
      [businessId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return { items: items.map((r): VerificationDto => toVerificationDto(r)), nextCursor };
  }

  /**
   * Owner-only archive (03 §6 ARCHIVED): stops all new activity; history, receipts and audit remain.
   * No HTTP operation exists in the v1 contract; exposed for a future owner/support workflow.
   */
  async archive(actor: Actor, businessId: string, reason: string): Promise<BusinessDto> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'business.profile.write');
      if (access.role !== 'OWNER') throw Errors.forbidden('Only the owner can archive the business');
      const row = await this.db.one(`SELECT id, status FROM businesses WHERE id = $1 FOR UPDATE`, [businessId]);
      if (row.status === 'ARCHIVED') throw Errors.conflict('INVALID_STATE_TRANSITION', 'The business is already archived');
      await this.db.exec(`UPDATE businesses SET status = 'ARCHIVED', version = version + 1, updated_at = now() WHERE id = $1`, [businessId]);
      await this.memberships.revokePendingInvitations(businessId);
      await this.audit.record({
        action: 'business.archived',
        resourceType: 'business',
        resourceId: businessId,
        businessId,
        regionId: access.regionId,
        reason,
        detail: { fromStatus: row.status },
      });
      return this.load(businessId);
    });
  }
}
