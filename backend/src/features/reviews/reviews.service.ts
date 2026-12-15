import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor, MAX_PAGE_SIZE } from '../../core/http/pagination';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor } from '../../core/security/actor';
import { AccessService, isUuid } from '../memberships/access.service';

export type ReviewStatus = 'PUBLISHED' | 'HIDDEN' | 'REMOVED_BY_AUTHOR';

/** Public projection (Review): no order id, contact, address or moderation internals. */
export interface ReviewDto {
  id: string;
  businessId: string;
  authorDisplayName: string;
  rating: number;
  body: string;
  createdAt: string;
  assurance: 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED';
  purchaseRefunded: boolean;
  reply?: string;
  status: ReviewStatus;
}

/**
 * Merchant projection (ManagedReview, A8): the public review plus its moderation state and the reply with its time.
 * Never the reviewer's order id, contact or account details.
 */
export interface ManagedReviewDto extends Omit<ReviewDto, 'reply'> {
  reply: { body: string; repliedAt: string } | null;
}

/** Author projection (MyReview): adds the author's own source order id. */
export interface MyReviewDto extends ReviewDto {
  orderId: string;
}

export interface ReviewInput {
  rating: number;
  body: string;
}

const TIME_KEY = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;

/**
 * Review projection. Reads `users.display_name` (chosen public name, never phone/email), `orders.assurance`/
 * `financial_status` and `refunds` READ-ONLY to label the purchase evidence accurately (owned by the users and
 * orders/payments features; guide §3 rule 2 read-only projection). A confirmed refund flips `purchaseRefunded`
 * but never deletes or hides the review (BR-031, T-027).
 */
const REVIEW_SELECT = `
  SELECT r.id, r.order_id, r.business_id, r.user_id, r.rating, r.body, r.status, r.created_at, r.created_at::text AS sort_key,
         u.display_name AS author_display_name, o.assurance,
         (o.financial_status IN ('PARTIALLY_REFUNDED','REFUNDED')
           OR EXISTS (SELECT 1 FROM refunds rf WHERE rf.order_id = r.order_id AND rf.status = 'SUCCEEDED')) AS purchase_refunded,
         rr.body AS reply_body, rr.created_at AS replied_at
    FROM reviews r
    JOIN users u ON u.id = r.user_id
    JOIN orders o ON o.id = r.order_id
    LEFT JOIN review_replies rr ON rr.review_id = r.id`;

function toReviewDto(r: Row): ReviewDto {
  const dto: ReviewDto = {
    id: r.id,
    businessId: r.business_id,
    authorDisplayName: String(r.author_display_name ?? '').slice(0, 120),
    rating: Number(r.rating),
    body: r.body,
    createdAt: new Date(r.created_at).toISOString(),
    assurance: r.assurance,
    purchaseRefunded: !!r.purchase_refunded,
    status: r.status,
  };
  if (r.reply_body != null) dto.reply = r.reply_body;
  return dto;
}

function toManagedReviewDto(r: Row): ManagedReviewDto {
  const { reply: _reply, ...base } = toReviewDto(r);
  return {
    ...base,
    reply: r.reply_body != null ? { body: r.reply_body, repliedAt: new Date(r.replied_at).toISOString() } : null,
  };
}

function toMyReviewDto(r: Row): MyReviewDto {
  return { ...toReviewDto(r), orderId: r.order_id };
}

/**
 * Transaction-linked reviews and seller replies (BE-019, BR-031, BR-041, 14-SECURITY §7). Owns `reviews`,
 * `review_revisions` and `review_replies`.
 *
 * - Only the claimed owner (`orders.customer_user_id`) of a COMPLETED merchant order can review it, once
 *   (UNIQUE(order_id) + composite FK to the order owner). Other users' or forged order ids are 404.
 * - Every submitted version (original and each edit) is appended to `review_revisions`.
 * - Merchants reply once per review (a repeated reply edits it, with an audit record of the previous text);
 *   there is no operation that lets a merchant delete, edit or hide a customer review.
 * - Only an explicit moderation HIDE decision hides a review; RESTORE republishes it; DISMISS changes nothing.
 * - Content is plain text: stored verbatim and returned as JSON strings, never interpreted as HTML.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly db: Db,
    private readonly outbox: OutboxService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async createReview(userId: string, orderId: string, input: ReviewInput): Promise<MyReviewDto> {
    return this.db.transaction(async () => {
      const order = await this.db.maybeOne(
        `SELECT o.id, o.business_id, o.status, b.region_id FROM orders o JOIN businesses b ON b.id = o.business_id
          WHERE o.id = $1 AND o.customer_user_id = $2`,
        [orderId, userId],
      );
      if (!order) throw Errors.notFound('Order not found');
      if (order.status !== 'COMPLETED') throw Errors.unprocessable('INELIGIBLE', 'Only a completed order can be reviewed');
      if ((await this.access.affiliatedBusinessIds(userId)).includes(order.business_id)) {
        throw Errors.unprocessable('INELIGIBLE', 'Members of a business cannot review their own business');
      }
      const inserted = await this.db.maybeOne<{ id: string }>(
        `INSERT INTO reviews(order_id, business_id, user_id, rating, body) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (order_id) DO NOTHING RETURNING id`,
        [orderId, order.business_id, userId, input.rating, input.body],
      );
      if (!inserted) throw Errors.conflict('REVIEW_ALREADY_EXISTS', 'This order already has a review; edit the existing review instead');
      await this.appendRevision(inserted.id, input, userId);
      await this.outbox.publish({
        type: 'review.created',
        aggregateType: 'review',
        aggregateId: inserted.id,
        aggregateVersion: 1,
        payload: { reviewId: inserted.id, orderId, businessId: order.business_id, regionId: order.region_id },
      });
      return this.getMyReview(userId, inserted.id);
    });
  }

  async editReview(userId: string, reviewId: string, input: ReviewInput): Promise<MyReviewDto> {
    return this.db.transaction(async () => {
      const review = await this.db.maybeOne(`SELECT id, rating, body, status FROM reviews WHERE id = $1 AND user_id = $2 FOR UPDATE`, [
        reviewId,
        userId,
      ]);
      if (!review) throw Errors.notFound('Review not found');
      if (review.status === 'REMOVED_BY_AUTHOR') throw Errors.unprocessable('INELIGIBLE', 'A removed review cannot be edited');
      if (Number(review.rating) !== input.rating || review.body !== input.body) {
        await this.db.exec(`UPDATE reviews SET rating = $2, body = $3, edited_at = now(), updated_at = now() WHERE id = $1`, [
          reviewId,
          input.rating,
          input.body,
        ]);
        await this.appendRevision(reviewId, input, userId);
      }
      return this.getMyReview(userId, reviewId);
    });
  }

  /** The author's own review (any status). */
  async getMyReview(userId: string, reviewId: string): Promise<MyReviewDto> {
    const row = await this.db.maybeOne(`${REVIEW_SELECT} WHERE r.id = $1 AND r.user_id = $2`, [reviewId, userId]);
    if (!row) throw Errors.notFound('Review not found');
    return toMyReviewDto(row);
  }

  /** Public list: PUBLISHED reviews of a publicly visible (VERIFIED) business, newest first. */
  async listBusinessReviews(businessId: string, page: { cursor?: string; limit?: number } = {}): Promise<{ items: ReviewDto[]; nextCursor: string | null }> {
    const business = await this.db.maybeOne(`SELECT id FROM businesses WHERE id = $1 AND status = 'VERIFIED'`, [businessId]);
    if (!business) throw Errors.notFound('Business not found');
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, page.limit ?? DEFAULT_PAGE_SIZE));
    const c = decodeCursor(page.cursor);
    if (c && (typeof c.k !== 'string' || !TIME_KEY.test(c.k) || !isUuid(c.id))) {
      throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    }
    const rows = await this.db.query(
      `${REVIEW_SELECT}
        WHERE r.business_id = $1 AND r.status = 'PUBLISHED'
          AND ($2::timestamptz IS NULL OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
        ORDER BY r.created_at DESC, r.id DESC LIMIT $4`,
      [businessId, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > limit && last ? encodeCursor({ k: last.sort_key, id: last.id }) : null;
    return { items: items.map(toReviewDto), nextCursor };
  }

  /**
   * listManagedReviews (A8) — `reviews.reply` for that business. The merchant's review inbox: PUBLISHED and
   * moderation-HIDDEN reviews (author-removed ones are gone), newest first, optionally only those without a reply.
   * `unansweredCount` counts every review in the inbox still waiting for a reply (independent of the page).
   */
  async listManagedReviews(
    actor: Actor,
    businessId: string,
    query: { unanswered?: boolean; cursor?: string; limit?: number },
  ): Promise<{ items: ManagedReviewDto[]; nextCursor: string | null; unansweredCount: number }> {
    const access = await this.access.requireBusiness(actor, businessId, 'reviews.reply');
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, query.limit ?? DEFAULT_PAGE_SIZE));
    const c = decodeCursor(query.cursor);
    if (c && (typeof c.k !== 'string' || !TIME_KEY.test(c.k) || !isUuid(c.id))) {
      throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    }
    const rows = await this.db.query(
      `${REVIEW_SELECT}
        WHERE r.business_id = $1 AND r.status IN ('PUBLISHED','HIDDEN')
          AND (NOT $2::boolean OR rr.id IS NULL)
          AND ($3::timestamptz IS NULL OR (r.created_at, r.id) < ($3::timestamptz, $4::uuid))
        ORDER BY r.created_at DESC, r.id DESC LIMIT $5`,
      [access.businessId, query.unanswered === true, c?.k ?? null, c?.id ?? null, limit + 1],
    );
    const counted = await this.db.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM reviews r
        WHERE r.business_id = $1 AND r.status IN ('PUBLISHED','HIDDEN')
          AND NOT EXISTS (SELECT 1 FROM review_replies rr WHERE rr.review_id = r.id)`,
      [access.businessId],
    );
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > limit && last ? encodeCursor({ k: last.sort_key, id: last.id }) : null;
    return { items: items.map(toManagedReviewDto), nextCursor, unansweredCount: counted.n };
  }

  /**
   * replyToReview: requires `reviews.reply` for that business; one reply per review, a repeat edits it. The FIRST
   * reply to a PUBLISHED review tells the reviewer (`review.replied` → in-app notice, A7); edits never re-notify.
   */
  async replyToReview(actor: Actor, businessId: string, reviewId: string, body: string): Promise<ReviewDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'reviews.reply');
    return this.db.transaction(async () => {
      const review = await this.db.maybeOne(`SELECT id, status, user_id FROM reviews WHERE id = $1 AND business_id = $2 FOR UPDATE`, [
        reviewId,
        access.businessId,
      ]);
      if (!review) throw Errors.notFound('Review not found');
      if (review.status === 'REMOVED_BY_AUTHOR') throw Errors.unprocessable('INELIGIBLE', 'The author removed this review');
      const previous = await this.db.maybeOne(`SELECT id, body, author_user_id FROM review_replies WHERE review_id = $1`, [reviewId]);
      if (!previous) {
        const reply = await this.db.one<{ id: string }>(
          `INSERT INTO review_replies(review_id, business_id, author_user_id, body) VALUES ($1,$2,$3,$4) RETURNING id`,
          [reviewId, access.businessId, access.userId, body],
        );
        if (review.status === 'PUBLISHED') {
          await this.outbox.publish({
            type: 'review.replied',
            aggregateType: 'review_reply',
            aggregateId: reply.id,
            aggregateVersion: 1,
            payload: { reviewId, replyId: reply.id, businessId: access.businessId, regionId: access.regionId, userId: review.user_id },
          });
        }
      } else if (previous.body !== body) {
        await this.db.exec(`UPDATE review_replies SET body = $2, author_user_id = $3, updated_at = now() WHERE id = $1`, [
          previous.id,
          body,
          access.userId,
        ]);
        await this.audit.record({
          action: 'review.reply.edited',
          resourceType: 'review_reply',
          resourceId: previous.id,
          actorUserId: access.userId,
          businessId: access.businessId,
          regionId: access.regionId,
          detail: { reviewId, previousBody: previous.body, previousAuthorUserId: previous.author_user_id },
        });
      }
      const row = await this.db.one(`${REVIEW_SELECT} WHERE r.id = $1 AND r.business_id = $2`, [reviewId, access.businessId]);
      return toReviewDto(row);
    });
  }

  /**
   * `moderation.decided` consumer effect. Applies only explicit HIDE / RESTORE decisions for reviews of a
   * business in the decision's region, and only when newer than the last applied decision (reordering-safe).
   */
  async applyModerationDecision(event: DomainEvent): Promise<void> {
    const p = event.payload as { reportId?: unknown; resourceType?: unknown; resourceId?: unknown; decision?: unknown; regionId?: unknown; reason?: unknown };
    if (p.resourceType !== 'REVIEW' || !isUuid(p.resourceId) || !isUuid(p.regionId)) return;
    const decision = typeof p.decision === 'string' ? p.decision.trim().toUpperCase() : '';
    const decidedAt = event.occurredAt;
    if (decision === 'HIDE') {
      const reason =
        typeof p.reason === 'string' && p.reason.trim()
          ? p.reason.trim().slice(0, 2000)
          : `Hidden by moderation decision${isUuid(p.reportId) ? ` (report ${p.reportId})` : ''}`;
      await this.db.exec(
        `UPDATE reviews r SET status = 'HIDDEN', moderation_reason = $3, moderated_at = $4::timestamptz, updated_at = now()
           FROM businesses b
          WHERE r.id = $1 AND b.id = r.business_id AND b.region_id = $2 AND r.status <> 'REMOVED_BY_AUTHOR'
            AND (r.moderated_at IS NULL OR r.moderated_at < $4::timestamptz)`,
        [p.resourceId, p.regionId, reason, decidedAt],
      );
    } else if (decision === 'RESTORE') {
      await this.db.exec(
        `UPDATE reviews r SET status = CASE WHEN r.status = 'HIDDEN' THEN 'PUBLISHED' ELSE r.status END,
                moderation_reason = CASE WHEN r.status = 'HIDDEN' THEN NULL ELSE r.moderation_reason END,
                moderated_at = $3::timestamptz, updated_at = now()
           FROM businesses b
          WHERE r.id = $1 AND b.id = r.business_id AND b.region_id = $2
            AND (r.moderated_at IS NULL OR r.moderated_at < $3::timestamptz)`,
        [p.resourceId, p.regionId, decidedAt],
      );
    }
    // DISMISS (and any unknown decision) changes nothing: valid criticism is never hidden implicitly (BR-041).
  }

  private async appendRevision(reviewId: string, input: ReviewInput, userId: string): Promise<void> {
    await this.db.exec(`INSERT INTO review_revisions(review_id, rating, body, edited_by) VALUES ($1,$2,$3,$4)`, [
      reviewId,
      input.rating,
      input.body,
      userId,
    ]);
  }
}
