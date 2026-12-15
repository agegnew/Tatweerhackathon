// Live Liwa post composer model (biz-engage §3.3.1, §4.3): the form, the checks the server makes, and the strict
// PostInput. PATCH is a full replacement, so the body always carries everything the form holds for the chosen kind.
// Pure: unit-tested in post-form.test.ts.
import type { Offer, Post, PostInput, PostKind } from '../shared/api';
import { DAY, isoToUaeInput, postPresetEnd, uaeInputToIso, uaeInputToMs } from '../shared/dates';

export const POST_KINDS: readonly PostKind[] = ['ANNOUNCEMENT', 'PRODUCT', 'LIVE_OFFER', 'VIDEO'];
export const TEXT_MAX = 4000;
export const TITLE_SOFT = 80;
export const BODY_SOFT = 500;
const MAX_WINDOW_DAYS = 90;
const MAX_LEAD_DAYS = 365;

export interface PostMedia {
  id: string;
  kind: 'IMAGE' | 'VIDEO' | null;
  url: string | null;
  durationSeconds?: number;
}

export interface PostForm {
  kind: PostKind;
  /** '' = the whole business. */
  branchId: string;
  productId: string;
  offerId: string;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  showAr: boolean;
  media: PostMedia | null;
  start: string;
  end: string;
}

export type PostField = 'kind' | 'branchId' | 'productId' | 'offerId' | 'titleEn' | 'titleAr' | 'bodyEn' | 'bodyAr' | 'media' | 'start' | 'end';

/** Keys of `postsCopy.err`. */
export type PostErrorKey =
  | 'title'
  | 'titleLong'
  | 'bodyNeedsEn'
  | 'bodyLong'
  | 'start'
  | 'startFar'
  | 'end'
  | 'endRequired'
  | 'endBeforeStart'
  | 'tooLong'
  | 'endPassed'
  | 'product'
  | 'offer'
  | 'video'
  | 'videoLong'
  | 'offerNotLive'
  | 'productNotOnSale'
  | 'branchClosed';

export type PostErrors = Partial<Record<PostField, PostErrorKey>>;

/** "Now" as a UAE datetime-local value (the minute). */
function nowInput(now: number): string {
  return isoToUaeInput(Math.floor(now / 60_000) * 60_000);
}

export function emptyPostForm(now: number, kind: PostKind = 'ANNOUNCEMENT'): PostForm {
  return {
    kind,
    branchId: '',
    productId: '',
    offerId: '',
    titleEn: '',
    titleAr: '',
    bodyEn: '',
    bodyAr: '',
    showAr: false,
    media: null,
    start: nowInput(now),
    end: postPresetEnd('days3', now) ?? '',
  };
}

/** "Promote in Live Liwa": the offer, its title, and a window clipped to the offer's end and to 90 days. */
export function promoteOfferForm(offer: Offer, now: number): PostForm {
  const base = emptyPostForm(now, 'LIVE_OFFER');
  const startMs = Math.max(now, Date.parse(offer.startsAt));
  const endMs = Math.min(Date.parse(offer.endsAt), startMs + MAX_WINDOW_DAYS * DAY);
  return {
    ...base,
    offerId: offer.id,
    titleEn: offer.title.en,
    titleAr: offer.title.ar ?? '',
    showAr: !!offer.title.ar,
    start: startMs > now ? isoToUaeInput(startMs) : base.start,
    end: isoToUaeInput(endMs),
  };
}

export function postToForm(p: Post): PostForm {
  return {
    kind: p.kind,
    branchId: p.branchId ?? '',
    productId: p.productId ?? '',
    offerId: p.offerId ?? '',
    titleEn: p.title.en,
    titleAr: p.title.ar ?? '',
    bodyEn: p.body?.en ?? '',
    bodyAr: p.body?.ar ?? '',
    showAr: !!(p.title.ar || p.body?.ar),
    media: p.mediaId
      ? { id: p.mediaId, kind: p.media?.kind ?? null, url: p.media?.url ?? null, durationSeconds: p.media?.durationSeconds }
      : null,
    start: isoToUaeInput(p.startsAt),
    end: p.endsAt ? isoToUaeInput(p.endsAt) : '',
  };
}

/** "Post again": same content, a fresh window from now. */
export function copyPostForm(p: Post, now: number): PostForm {
  const base = emptyPostForm(now, p.kind);
  return { ...postToForm(p), start: base.start, end: base.end };
}

/** Client checks mirroring PostInput and the publish rules (POST_INCOMPLETE, window limits). */
export function validatePost(form: PostForm, now: number, opts: { publish: boolean }): { errors: PostErrors; input: PostInput | null } {
  const errors: PostErrors = {};
  const titleEn = form.titleEn.trim();
  const titleAr = form.showAr ? form.titleAr.trim() : '';
  const bodyEn = form.bodyEn.trim();
  const bodyAr = form.showAr ? form.bodyAr.trim() : '';

  if (!titleEn) errors.titleEn = 'title';
  else if (titleEn.length > TEXT_MAX) errors.titleEn = 'titleLong';
  if (titleAr.length > TEXT_MAX) errors.titleAr = 'titleLong';
  if (bodyAr && !bodyEn) errors.bodyEn = 'bodyNeedsEn';
  if (bodyEn.length > TEXT_MAX) errors.bodyEn = 'bodyLong';
  if (bodyAr.length > TEXT_MAX) errors.bodyAr = 'bodyLong';

  const start = uaeInputToMs(form.start);
  const end = form.end ? uaeInputToMs(form.end) : null;
  if (start === null) errors.start = 'start';
  else if (start > now + MAX_LEAD_DAYS * DAY) errors.start = 'startFar';
  if (form.end && end === null) errors.end = 'end';
  else if (end === null) {
    if (opts.publish) errors.end = 'endRequired';
  } else if (start !== null) {
    if (end <= start) errors.end = 'endBeforeStart';
    else if (end - start > MAX_WINDOW_DAYS * DAY) errors.end = 'tooLong';
    else if (opts.publish && end <= now) errors.end = 'endPassed';
  }

  if (opts.publish) {
    if (form.kind === 'PRODUCT' && !form.productId) errors.productId = 'product';
    if (form.kind === 'LIVE_OFFER' && !form.offerId) errors.offerId = 'offer';
    if (form.kind === 'VIDEO' && (!form.media || form.media.kind !== 'VIDEO')) errors.media = 'video';
  }
  if (form.kind === 'VIDEO' && form.media?.durationSeconds && form.media.durationSeconds > 60) errors.media = 'videoLong';

  if (Object.keys(errors).length) return { errors, input: null };
  const input: PostInput = {
    kind: form.kind,
    title: titleAr ? { en: titleEn, ar: titleAr } : { en: titleEn },
    startsAt: uaeInputToIso(form.start)!,
  };
  if (bodyEn) input.body = bodyAr ? { en: bodyEn, ar: bodyAr } : { en: bodyEn };
  if (form.branchId) input.branchId = form.branchId;
  if (form.media) input.mediaId = form.media.id;
  if (form.kind === 'PRODUCT' && form.productId) input.productId = form.productId;
  if (form.kind === 'LIVE_OFFER' && form.offerId) input.offerId = form.offerId;
  if (form.end) input.endsAt = uaeInputToIso(form.end)!;
  return { errors, input };
}

/** POST_INCOMPLETE / VALIDATION_ERROR field path → form field. */
export function postFieldOf(path: string): PostField | null {
  if (path === 'endsAt') return 'end';
  if (path === 'startsAt') return 'start';
  if (path === 'mediaId') return 'media';
  if (path === 'productId') return 'productId';
  if (path === 'offerId') return 'offerId';
  if (path === 'branchId') return 'branchId';
  if (path.startsWith('title.ar')) return 'titleAr';
  if (path.startsWith('title')) return 'titleEn';
  if (path.startsWith('body.ar')) return 'bodyAr';
  if (path.startsWith('body')) return 'bodyEn';
  return null;
}
