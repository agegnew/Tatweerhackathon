import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { DEFAULT_PAGE_SIZE, list, ok } from '../../core/http/pagination';
import { zQueryInt, zUuid, ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { ReviewsService } from './reviews.service';

/** Plain text: any printable text (HTML is kept literally, never interpreted); C0 controls other than tab/CR/LF are rejected. */
function hasForbiddenControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) return true;
  }
  return false;
}
const plainText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !hasForbiddenControlChars(s), { message: 'Control characters are not allowed' });

const ReviewInput = z.strictObject({
  rating: z.number().int().min(1).max(5),
  body: plainText(3000),
});
const ReplyInput = z.strictObject({
  body: plainText(3000)
    .refine((s) => s.length >= 1, { message: 'Reply must not be empty' })
    .refine((s) => s.trim().length > 0, { message: 'Reply must contain text' }),
});
const PageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: zQueryInt(1, 100).default(DEFAULT_PAGE_SIZE),
});
/** listManagedReviews query: `unanswered=true` keeps only reviews still waiting for a reply. */
const ManagedReviewsQuery = z.strictObject({
  unanswered: z.enum(['true', 'false']).optional(),
  cursor: z.string().max(200).optional(),
  limit: zQueryInt(1, 100).default(DEFAULT_PAGE_SIZE),
});

@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  /** createReview — one review by the claimed owner of a completed merchant order. */
  @Post('orders/:orderId/reviews')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createReview')
  async createReview(
    @CurrentActor() actor: Actor,
    @Param('orderId', new ZodPipe(zUuid)) orderId: string,
    @Body(new ZodPipe(ReviewInput)) body: z.infer<typeof ReviewInput>,
  ) {
    return ok(await this.reviews.createReview(actor.user!.id, orderId, body));
  }

  /** getMyReview — author only (any status, e.g. HIDDEN after moderation); anyone else gets 404. */
  @Get('reviews/:reviewId')
  @RequireUser()
  async getMyReview(@CurrentActor() actor: Actor, @Param('reviewId', new ZodPipe(zUuid)) reviewId: string) {
    return ok(await this.reviews.getMyReview(actor.user!.id, reviewId));
  }

  /** editReview — author only; every version is retained in review_revisions. */
  @Patch('reviews/:reviewId')
  @RequireUser()
  async editReview(
    @CurrentActor() actor: Actor,
    @Param('reviewId', new ZodPipe(zUuid)) reviewId: string,
    @Body(new ZodPipe(ReviewInput)) body: z.infer<typeof ReviewInput>,
  ) {
    return ok(await this.reviews.editReview(actor.user!.id, reviewId, body));
  }

  /** listBusinessReviews — public, visible reviews with transaction assurance and refund label. */
  @Get('businesses/:businessId/reviews')
  @Header('Cache-Control', 'public, max-age=60')
  async listBusinessReviews(
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Query(new ZodPipe(PageQuery)) q: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.reviews.listBusinessReviews(businessId, q);
    return list(items, nextCursor);
  }

  /**
   * listManagedReviews — `reviews.reply` on that business: the merchant's review inbox (PUBLISHED and moderation-HIDDEN
   * reviews with status and reply), plus `unansweredCount` on the page. Private: Cache-Control no-store.
   */
  @Get('businesses/:businessId/management/reviews')
  @Header('Cache-Control', 'no-store')
  @RequireUser()
  async listManagedReviews(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Query(new ZodPipe(ManagedReviewsQuery)) q: z.infer<typeof ManagedReviewsQuery>,
  ) {
    const page = await this.reviews.listManagedReviews(actor, businessId, {
      unanswered: q.unanswered === 'true',
      cursor: q.cursor,
      limit: q.limit,
    });
    return { data: page.items, page: { nextCursor: page.nextCursor, unansweredCount: page.unansweredCount } };
  }

  /** replyToReview — `reviews.reply` on the review's business; one reply per review (repeat edits it). */
  @Post('businesses/:businessId/reviews/:reviewId/reply')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('replyToReview')
  async replyToReview(
    @CurrentActor() actor: Actor,
    @Param('businessId', new ZodPipe(zUuid)) businessId: string,
    @Param('reviewId', new ZodPipe(zUuid)) reviewId: string,
    @Body(new ZodPipe(ReplyInput)) body: z.infer<typeof ReplyInput>,
  ) {
    return ok(await this.reviews.replyToReview(actor, businessId, reviewId, body.body));
  }
}
