import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { assertVersion } from '../../core/http/etag';
import { ErrorDetail, Errors } from '../../core/http/errors';
import { decodeCursor, paginate } from '../../core/http/pagination';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { Actor } from '../../core/security/actor';
import { MAX_VIDEO_SECONDS } from '../media/media.policy';
import { MediaService } from '../media/media.service';
import { AccessService, BusinessAccess, isUuid } from '../memberships/access.service';
import { CURSOR_INSTANT_RE, cursorInstantSql, PageQueryDto } from './content.schemas';
import { displayStatus, PostDto, postLifecycle, toPostDto } from './post-projection';
import { PostInputDto, PostKind } from './posts.schemas';

export interface Versioned<T> {
  data: T;
  version: number;
}

/** The link/schedule fields that publication validates (from an input or a stored row). */
interface PostRefs {
  kind: PostKind;
  branchId: string | null;
  mediaId: string | null;
  productId: string | null;
  offerId: string | null;
  startsAt: Date;
  endsAt: Date | null;
}

type Mode = 'draft' | 'publish';

/**
 * Merchant-controlled Live Liwa posts (BE-024). Owns `posts`.
 *
 * Lifecycle: DRAFT → PUBLISHED (publishPost, `content.publish`) → HIDDEN (unpublishPost, reason audited) →
 * PUBLISHED again; a published post whose window ended is EXPIRED (computed on read, persisted by the
 * `live-liwa.expire-posts` job) and stays in the owner's history only. Editing (`content.write`) is allowed
 * for drafts and unpublished posts; a SCHEDULED (published, not yet started) post may be edited only by a
 * member who also holds `content.publish`, because the edit changes already-approved public content; a LIVE
 * or EXPIRED post is not editable (unpublish first / create a new post).
 *
 * Moderation (`moderation.decided` HIDE/RESTORE for resourceType POST) is an independent overlay
 * (moderation_hidden) ordered by decision time, so a redelivered older HIDE cannot undo a newer RESTORE,
 * RESTORE never republishes a post the merchant unpublished and unpublish/republish cannot clear a HIDE.
 *
 * Links resolve only to the business's own resources: media through MediaService.requireAttachable
 * (same business, APPROVED); products/offers/branches by read-only reference checks scoped by business_id
 * (catalog/offers/businesses own those tables; this service never writes them). Publication additionally
 * requires a VERIFIED business (BR-008), an ACTIVE product, a PUBLISHED non-ended offer, an ACTIVE branch,
 * a ≤60 s video for VIDEO posts and an end instant in the future.
 *
 * Branch scope: a branch-restricted member may only link (and edit/publish posts of) branches its
 * membership covers; business-wide posts (no branch) follow the business-level permission alone.
 */
@Injectable()
export class PostsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------------------------------------ reads

  /** listManagedPosts — `content.read`; every status including drafts, unpublished, expired and hidden. */
  async listManaged(actor: Actor, businessId: string, query: PageQueryDto): Promise<{ items: PostDto[]; nextCursor: string | null }> {
    const access = await this.access.requireBusiness(actor, businessId, 'content.read');
    const cursor = decodeCursor(query.cursor);
    if (cursor && (typeof cursor.k !== 'string' || !CURSOR_INSTANT_RE.test(cursor.k) || !isUuid(cursor.id))) {
      throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    }
    const rows = await this.db.query<Row & { id: string; sort_key: string }>(
      `SELECT p.*, ${cursorInstantSql('p.created_at')} AS sort_key FROM posts p
        WHERE p.business_id = $1
          AND ($2::timestamptz IS NULL OR (p.created_at, p.id) < ($2::timestamptz, $3::uuid))
        ORDER BY p.created_at DESC, p.id DESC LIMIT $4`,
      [access.businessId, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1],
    );
    const page = paginate(rows, query.limit, (r) => r.sort_key);
    return { items: await this.hydrate(page.items), nextCursor: page.nextCursor };
  }

  // ------------------------------------------------------------------------------------------------ commands

  /** createPost — `content.write`; always a DRAFT. Links are checked now so a draft never references another tenant. */
  async create(actor: Actor, businessId: string, input: PostInputDto): Promise<Versioned<PostDto>> {
    const access = await this.access.requireBusiness(actor, businessId, 'content.write');
    return this.db.transaction(async () => {
      await this.checkReferences(access, refsOf(input), 'draft', new Date());
      const row = await this.db.one<{ id: string }>(
        `INSERT INTO posts(region_id, business_id, branch_id, media_id, offer_id, product_id, kind, title_en, title_ar,
                           body_en, body_ar, starts_at, ends_at, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'DRAFT',$14) RETURNING id`,
        [access.regionId, access.businessId, ...editableValues(input), access.userId],
      );
      return this.loadVersioned(access.businessId, row.id);
    });
  }

  /** updatePost — `content.write`; full replacement of the editable fields; optional If-Match (412 when stale). */
  async update(
    actor: Actor,
    businessId: string,
    postId: string,
    expectedVersion: number | undefined,
    input: PostInputDto,
  ): Promise<Versioned<PostDto>> {
    const access = await this.access.requireBusiness(actor, businessId, 'content.write');
    return this.db.transaction(async () => {
      const row = await this.lockOwned(access, postId);
      assertVersion(expectedVersion, row.version);
      const now = new Date();
      const life = postLifecycle(row, now);
      if (life === 'LIVE' || life === 'EXPIRED') {
        throw Errors.conflict(
          'POST_NOT_EDITABLE',
          life === 'LIVE' ? 'A live post cannot be edited; unpublish it first' : 'An expired post is kept as history; create a new post',
        );
      }
      let mode: Mode = 'draft';
      if (life === 'SCHEDULED') {
        // The post is already approved for publication: changing it is a publication decision.
        if (!access.permissions.has('content.publish')) throw Errors.forbidden('Editing a scheduled post requires content.publish');
        this.access.requireOperational(access);
        mode = 'publish';
      }
      await this.checkReferences(access, refsOf(input), mode, now);
      await this.db.exec(
        `UPDATE posts SET branch_id = $3, media_id = $4, offer_id = $5, product_id = $6, kind = $7, title_en = $8, title_ar = $9,
                body_en = $10, body_ar = $11, starts_at = $12, ends_at = $13, version = version + 1, updated_at = now()
          WHERE id = $1 AND business_id = $2`,
        [row.id, access.businessId, ...editableValues(input)],
      );
      return this.loadVersioned(access.businessId, row.id);
    });
  }

  /** publishPost — `content.publish`; DRAFT/unpublished → PUBLISHED after completeness, media and link checks. */
  async publish(actor: Actor, businessId: string, postId: string): Promise<Versioned<PostDto>> {
    const access = await this.access.requireBusiness(actor, businessId, 'content.publish');
    this.access.requireOperational(access);
    return this.db.transaction(async () => {
      const row = await this.lockOwned(access, postId);
      if (row.status !== 'DRAFT' && row.status !== 'HIDDEN') {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `A ${row.status} post cannot be published`);
      }
      await this.checkReferences(access, refsOfRow(row), 'publish', new Date());
      // First publication instant only: republishing never re-bumps the post in the feed.
      await this.db.exec(
        `UPDATE posts SET status = 'PUBLISHED', published_at = COALESCE(published_at, now()), version = version + 1, updated_at = now()
          WHERE id = $1 AND business_id = $2`,
        [row.id, access.businessId],
      );
      await this.audit.record({
        action: 'post.published',
        resourceType: 'post',
        resourceId: row.id,
        businessId: access.businessId,
        regionId: access.regionId,
        detail: { fromStatus: row.status, kind: row.kind },
      });
      return this.loadVersioned(access.businessId, row.id);
    });
  }

  /** unpublishPost — `content.publish`; PUBLISHED/EXPIRED → HIDDEN; the reason is kept in the audit history. */
  async unpublish(actor: Actor, businessId: string, postId: string, reason: string): Promise<Versioned<PostDto>> {
    const access = await this.access.requireBusiness(actor, businessId, 'content.publish');
    return this.db.transaction(async () => {
      const row = await this.lockOwned(access, postId);
      if (row.status !== 'PUBLISHED' && row.status !== 'EXPIRED') {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `A ${row.status} post cannot be unpublished`);
      }
      await this.db.exec(
        `UPDATE posts SET status = 'HIDDEN', version = version + 1, updated_at = now() WHERE id = $1 AND business_id = $2`,
        [row.id, access.businessId],
      );
      await this.audit.record({
        action: 'post.unpublished',
        resourceType: 'post',
        resourceId: row.id,
        businessId: access.businessId,
        regionId: access.regionId,
        reason,
        detail: { fromStatus: row.status },
      });
      return this.loadVersioned(access.businessId, row.id);
    });
  }

  // ------------------------------------------------------------------------------------------------ async inputs

  /**
   * `moderation.decided` consumer (resourceType POST). HIDE/RESTORE apply only when newer than the last
   * applied decision (event occurredAt) and only to a post of the decision's region; DISMISS changes nothing.
   * Moderation never bumps the merchant-facing version (it is not an edit of the content).
   */
  async applyModerationDecision(event: DomainEvent): Promise<void> {
    const p = event.payload as { reportId?: unknown; resourceType?: unknown; resourceId?: unknown; decision?: unknown; regionId?: unknown; reason?: unknown };
    if (p.resourceType !== 'POST' || !isUuid(p.resourceId) || !isUuid(p.regionId)) return;
    const decision = typeof p.decision === 'string' ? p.decision.trim().toUpperCase() : '';
    const decidedAt = event.occurredAt;
    if (decision === 'HIDE') {
      const reason =
        typeof p.reason === 'string' && p.reason.trim()
          ? p.reason.trim().slice(0, 2000)
          : `Hidden by moderation decision${isUuid(p.reportId) ? ` (report ${p.reportId})` : ''}`;
      await this.db.exec(
        `UPDATE posts SET moderation_hidden = true, moderation_reason = $3, moderated_at = $4::timestamptz, updated_at = now()
          WHERE id = $1 AND region_id = $2 AND (moderated_at IS NULL OR moderated_at < $4::timestamptz)`,
        [p.resourceId, p.regionId, reason, decidedAt],
      );
    } else if (decision === 'RESTORE') {
      await this.db.exec(
        `UPDATE posts SET moderation_hidden = false, moderation_reason = NULL, moderated_at = $3::timestamptz, updated_at = now()
          WHERE id = $1 AND region_id = $2 AND (moderated_at IS NULL OR moderated_at < $3::timestamptz)`,
        [p.resourceId, p.regionId, decidedAt],
      );
    }
  }

  /** `live-liwa.expire-posts` job: persists EXPIRED for published posts whose window ended (bounded batch). */
  async expireEndedPosts(): Promise<number> {
    const res = await this.db.exec(
      `UPDATE posts SET status = 'EXPIRED', version = version + 1, updated_at = now()
        WHERE id IN (SELECT id FROM posts WHERE status = 'PUBLISHED' AND ends_at <= now()
                      ORDER BY ends_at, id LIMIT 500 FOR UPDATE SKIP LOCKED)`,
    );
    return res.rowCount;
  }

  // ------------------------------------------------------------------------------------------------ internals

  private async lockOwned(access: BusinessAccess, postId: string): Promise<Row> {
    if (!isUuid(postId)) throw Errors.notFound('Post not found');
    const row = await this.db.maybeOne(`SELECT * FROM posts WHERE id = $1 AND business_id = $2 FOR UPDATE`, [postId, access.businessId]);
    if (!row) throw Errors.notFound('Post not found');
    if (row.branch_id && !this.access.coversBranch(access, row.branch_id)) {
      throw Errors.forbidden('Your membership does not cover this post’s branch');
    }
    return row;
  }

  private async loadVersioned(businessId: string, postId: string): Promise<Versioned<PostDto>> {
    const row = await this.db.one(`SELECT * FROM posts WHERE id = $1 AND business_id = $2`, [postId, businessId]);
    const [dto] = await this.hydrate([row]);
    return { data: dto, version: row.version };
  }

  private async hydrate(rows: Row[]): Promise<PostDto[]> {
    const media = await this.media.publicMedia(rows.map((r) => r.media_id as string | null).filter((m): m is string => !!m));
    const now = new Date();
    return rows.map((r) => toPostDto(r, media, displayStatus(r, now)));
  }

  /**
   * Validates every link against the business (and, for publication, current public eligibility).
   * Draft mode: the branch must be the business's and inside the member's scope; media must be attachable
   * (same business, APPROVED, short video); product/offer must belong to the business.
   * Publish mode additionally: kind-specific completeness, an end instant in the future, an ACTIVE branch,
   * an ACTIVE product and a PUBLISHED offer whose published terms have not ended.
   */
  private async checkReferences(access: BusinessAccess, refs: PostRefs, mode: Mode, now: Date): Promise<void> {
    const businessId = access.businessId;
    if (mode === 'publish') {
      const missing: ErrorDetail[] = [];
      if (refs.kind === 'VIDEO' && !refs.mediaId) missing.push({ field: 'mediaId', message: 'A VIDEO post needs an approved short video' });
      if (refs.kind === 'PRODUCT' && !refs.productId) missing.push({ field: 'productId', message: 'A PRODUCT post links one of your products' });
      if (refs.kind === 'LIVE_OFFER' && !refs.offerId) missing.push({ field: 'offerId', message: 'A LIVE_OFFER post links an actual offer definition' });
      if (!refs.endsAt) missing.push({ field: 'endsAt', message: 'A published Live Liwa post needs an end instant' });
      if (missing.length) throw Errors.unprocessable('POST_INCOMPLETE', 'The post is not complete enough to publish', missing);
      if (refs.endsAt && refs.endsAt.getTime() <= now.getTime()) {
        throw Errors.unprocessable('POST_WINDOW_ENDED', 'The post window has already ended', [{ field: 'endsAt' }]);
      }
    }

    if (refs.branchId) {
      await this.access.requireBranchInScope(access, refs.branchId);
      if (mode === 'publish') {
        const branch = await this.db.maybeOne(
          `SELECT 1 FROM branches WHERE id = $1 AND business_id = $2 AND status = 'ACTIVE' AND (valid_until IS NULL OR valid_until > $3)`,
          [refs.branchId, businessId, now],
        );
        if (!branch) throw Errors.unprocessable('BRANCH_NOT_AVAILABLE', 'The linked branch is not open to the public', [{ field: 'branchId' }]);
      }
    }

    if (refs.mediaId) {
      await this.media.requireAttachable(businessId, [refs.mediaId]);
      // Read-only fact check (media owns the table): kind and probed duration of the attachable asset.
      const asset = await this.db.one<{ kind: string; duration_seconds: number | null }>(
        `SELECT kind, duration_seconds FROM media_assets WHERE id = $1 AND business_id = $2`,
        [refs.mediaId, businessId],
      );
      if (refs.kind === 'VIDEO' && asset.kind !== 'VIDEO') {
        throw Errors.unprocessable('MEDIA_NOT_ATTACHABLE', 'A VIDEO post needs a video asset', [{ field: 'mediaId', reason: 'VIDEO_REQUIRED' }]);
      }
      if (asset.kind === 'VIDEO' && !(asset.duration_seconds && asset.duration_seconds >= 1 && asset.duration_seconds <= MAX_VIDEO_SECONDS)) {
        throw Errors.unprocessable('MEDIA_NOT_ATTACHABLE', `Only short videos of at most ${MAX_VIDEO_SECONDS} seconds can be attached`, [
          { field: 'mediaId', reason: 'VIDEO_TOO_LONG' },
        ]);
      }
    }

    if (refs.productId) {
      const product = await this.db.maybeOne<{ status: string; moderation_hidden: boolean }>(
        `SELECT status, moderation_hidden FROM products WHERE id = $1 AND business_id = $2`,
        [refs.productId, businessId],
      );
      if (!product || (mode === 'publish' && (product.status !== 'ACTIVE' || product.moderation_hidden))) {
        throw Errors.unprocessable(
          'PRODUCT_NOT_LINKABLE',
          product ? 'Only an active product can be promoted' : 'The product must be one of this business’s products',
          [{ field: 'productId' }],
        );
      }
    }

    if (refs.offerId) {
      const offer = await this.db.maybeOne<{ status: string; current: boolean }>(
        `SELECT o.status, EXISTS (SELECT 1 FROM offer_versions ov WHERE ov.offer_id = o.id AND ov.published_at IS NOT NULL AND ov.ends_at > $3) AS current
           FROM offers o WHERE o.id = $1 AND o.business_id = $2`,
        [refs.offerId, businessId, now],
      );
      if (!offer || (mode === 'publish' && (offer.status !== 'PUBLISHED' || !offer.current))) {
        throw Errors.unprocessable(
          'OFFER_NOT_LINKABLE',
          offer ? 'Only a published, current offer can be promoted' : 'The offer must be one of this business’s offers',
          [{ field: 'offerId' }],
        );
      }
    }
  }
}

function refsOf(input: PostInputDto): PostRefs {
  return {
    kind: input.kind,
    branchId: input.branchId ?? null,
    mediaId: input.mediaId ?? null,
    productId: input.productId ?? null,
    offerId: input.offerId ?? null,
    startsAt: input.startsAt,
    endsAt: input.endsAt ?? null,
  };
}

function refsOfRow(row: Row): PostRefs {
  return {
    kind: row.kind,
    branchId: row.branch_id ?? null,
    mediaId: row.media_id ?? null,
    productId: row.product_id ?? null,
    offerId: row.offer_id ?? null,
    startsAt: row.starts_at,
    endsAt: row.ends_at ?? null,
  };
}

/** Column values for (branch_id, media_id, offer_id, product_id, kind, title_en, title_ar, body_en, body_ar, starts_at, ends_at). */
function editableValues(input: PostInputDto): unknown[] {
  return [
    input.branchId ?? null,
    input.mediaId ?? null,
    input.offerId ?? null,
    input.productId ?? null,
    input.kind,
    input.title.en,
    input.title.ar || null,
    input.body?.en ?? '',
    input.body?.ar || null,
    input.startsAt,
    input.endsAt ?? null,
  ];
}
