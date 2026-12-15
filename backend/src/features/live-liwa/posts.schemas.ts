import { z } from 'zod';
import { checkWindow, LocalizedText, requiredPlainText, zCursor, zInstant, zLimit } from './content.schemas';

export const POST_KINDS = ['VIDEO', 'PRODUCT', 'LIVE_OFFER', 'ANNOUNCEMENT'] as const;
export type PostKind = (typeof POST_KINDS)[number];

/** Live Liwa is time-bounded publishing: a post window may span at most this many days. */
export const MAX_POST_WINDOW_DAYS = 90;
/** A post may be scheduled at most this far ahead. */
export const MAX_POST_SCHEDULE_AHEAD_DAYS = 365;

/**
 * OpenAPI PostInput, used by createPost and (as a full replacement of the editable fields) updatePost:
 * an optional field omitted on update is cleared, so a merchant can remove a media/product/branch link.
 * Drafts may be incomplete; publication completeness is checked by the service (publishPost).
 */
export const PostInput = z
  .strictObject({
    branchId: z.uuid().optional(),
    kind: z.enum(POST_KINDS),
    title: LocalizedText,
    body: LocalizedText.optional(),
    mediaId: z.uuid().optional(),
    offerId: z.uuid().optional(),
    productId: z.uuid().optional(),
    startsAt: zInstant,
    endsAt: zInstant.optional(),
  })
  .superRefine((v, ctx) => checkWindow(ctx, v.startsAt, v.endsAt, { maxDays: MAX_POST_WINDOW_DAYS, aheadDays: MAX_POST_SCHEDULE_AHEAD_DAYS, noun: 'post' }));
export type PostInputDto = z.infer<typeof PostInput>;

/** publishPost has no request body; anything sent is rejected rather than silently ignored. */
export const EmptyBody = z.strictObject({});

/** unpublishPost: the reason is kept in the audit history (never shown publicly). */
export const UnpublishInput = z.strictObject({ reason: requiredPlainText(1000) });
export type UnpublishInputDto = z.infer<typeof UnpublishInput>;

/**
 * listFeed query. `following` is `const: true` in the contract: only the literal `true` is accepted. `businessId`
 * narrows the region's feed to one business (storefront).
 */
export const FeedQuery = z.strictObject({
  regionId: z.uuid(),
  following: z.literal('true').optional(),
  businessId: z.uuid().optional(),
  cursor: zCursor,
  limit: zLimit,
});
export type FeedQueryDto = z.infer<typeof FeedQuery>;
