'use client';

// "Rate your visit" on a completed order (FE-022 / UF-009, cust-social §2.2). A review is optional, never a condition
// for a receipt or a stamp, carries no reward, and has no marketing checkbox: following and news are offered after it
// as two separate choices that start off.
//   not collected yet      one quiet line ("You can rate your visit after you collect your order.")
//   canReview              the form: five radio stars, optional words, Post review (POST /orders/{id}/reviews)
//   just posted / edited   a thanks card with the review, Edit, Follow and Get news
//   reviewed before        "Your review" (GET /reviews/{reviewId}) with its status, the shop's reply and Edit
// One Idempotency-Key per submit intent: a retry after a network failure reuses it, any change of stars or words
// makes a new one. After a post or an edit the store page reads fresh reviews (bumpReviewsVersion).
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { useSession } from '@/core/session';
import { IconCheckCircle } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { FollowButton } from '@/features/following';
import { NewsSheet } from '@/features/notifications';
import { reviewsCopy } from './copy';
import { bumpReviewsVersion, rememberMyReview, replyText, storedReviewId, type MyReview, type Rating, type ReviewableOrder } from './reviews-api';
import r from './reviews.module.css';
import { StarInput, Stars } from './stars';

const MAX_BODY = 3000;
const REFUNDED = new Set(['REFUNDED', 'PARTIALLY_REFUNDED']);

export interface OrderReviewProps {
  order: ReviewableOrder;
  /** The shop's name as the order page shows it. */
  businessName: string;
  /** Read the order again (after a post, or when the server says it is already reviewed). */
  onChanged?: () => void;
}

export function OrderReview({ order, businessName, onChanged }: OrderReviewProps) {
  const t = useT(reviewsCopy);
  const [mine, setMine] = useState<MyReview | null>(null);
  const [mode, setMode] = useState<'auto' | 'editing' | 'thanks'>('auto');
  const [updated, setUpdated] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const reviewId = mine?.id ?? order.reviewId ?? (order.canReview ? undefined : storedReviewId(order.id));
  const fetched = useApi<{ data: MyReview }>(reviewId && !mine ? `/reviews/${encodeURIComponent(reviewId)}` : null);
  const current = mine ?? fetched.data?.data ?? null;
  const name = businessName || t('theShop');

  if (order.status !== 'COMPLETED') {
    // Cancelled, or refunded before it was collected: there is no visit to rate.
    if (order.status === 'CANCELLED' || order.financialStatus === 'REFUNDED') return null;
    return <p className={`${u.small} ${u.muted} ${r.later}`}>{t('later')}</p>;
  }

  const saved = (review: MyReview, edited: boolean) => {
    rememberMyReview(order.id, review.id);
    bumpReviewsVersion();
    setMine(review);
    setUpdated(edited);
    setMode('thanks');
    setNotice(null);
    if (!edited) onChanged?.();
  };

  if (mode === 'editing' && current) {
    return <ReviewForm order={order} businessName={name} initial={current} onSaved={(rev) => saved(rev, true)} onCancel={() => setMode(mine ? 'thanks' : 'auto')} />;
  }

  if (mode === 'thanks' && mine) {
    return <ThanksCard review={mine} businessId={order.businessId} businessName={name} updated={updated} onEdit={() => setMode('editing')} />;
  }

  if (order.canReview && !reviewId) {
    return (
      <>
        {notice && (
          <p className={u.notice} role="status">
            {notice}
          </p>
        )}
        <ReviewForm
          order={order}
          businessName={name}
          onSaved={(rev) => saved(rev, false)}
          onAlready={() => {
            setNotice(t('errors.already'));
            onChanged?.();
          }}
        />
      </>
    );
  }

  if (!reviewId) return null;
  if (fetched.loading && !current) return <div className={`${u.skeleton} ${r.mineSkeleton}`} aria-busy="true" aria-label={t('mine.loading')} />;
  if (!current) {
    // Not this visitor's review (or gone): say nothing rather than something untrue.
    if (fetched.error instanceof ApiError && fetched.error.status === 404) return null;
    return fetched.error ? (
      <p className={u.error} role="alert">
        {t('mine.error')}{' '}
        <button type="button" className={u.textButton} onClick={fetched.reload}>
          {t('ui.retry')}
        </button>
      </p>
    ) : null;
  }
  return (
    <>
      {notice && (
        <p className={u.notice} role="status">
          {notice}
        </p>
      )}
      <YourReview review={current} businessId={order.businessId} businessName={name} onEdit={() => setMode('editing')} />
    </>
  );
}

interface ReviewFormProps {
  order: ReviewableOrder;
  businessName: string;
  /** Editing an existing review (PATCH) instead of posting a new one. */
  initial?: MyReview;
  onSaved: (review: MyReview) => void;
  onCancel?: () => void;
  onAlready?: () => void;
}

function ReviewForm({ order, businessName, initial, onSaved, onCancel, onAlready }: ReviewFormProps) {
  const t = useT(reviewsCopy);
  const id = useId().replace(/:/g, '');
  const [rating, setRating] = useState<Rating | null>(initial ? (Math.min(5, Math.max(1, Math.round(initial.rating))) as Rating) : null);
  const [body, setBody] = useState(initial?.body ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field?: 'rating' | 'body' } | null>(null);
  const key = useRef<string | null>(null);
  const editing = Boolean(initial);

  function changed() {
    key.current = null;
    setError(null);
  }

  async function submit() {
    if (busy) return;
    if (!rating) {
      setError({ text: t('form.chooseStars'), field: 'rating' });
      return;
    }
    if (body.length > MAX_BODY) {
      setError({ text: t('form.tooLong'), field: 'body' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = { rating, body: body.trim() };
      let review: MyReview;
      if (initial) {
        review = (await api.patch<{ data: MyReview }>(`/reviews/${encodeURIComponent(initial.id)}`, payload)).data;
      } else {
        key.current ??= newIdempotencyKey();
        review = (await api.post<{ data: MyReview }>(`/orders/${encodeURIComponent(order.id)}/reviews`, payload, { idempotencyKey: key.current })).data;
      }
      key.current = null;
      onSaved(review);
    } catch (err) {
      if (!(err instanceof ApiError)) {
        // No answer: the key is kept, so trying again cannot post twice.
        setError({ text: t('errors.NETWORK_ERROR') });
        return;
      }
      key.current = null;
      if (err.code === 'REVIEW_ALREADY_EXISTS') {
        // The page says it once (above the review it then shows); without that hook, say it here.
        if (onAlready) onAlready();
        else setError({ text: t('errors.already') });
      } else if (err.status === 422) {
        const why = err.message.toLowerCase();
        setError({ text: why.includes('member') ? t('errors.member') : why.includes('removed') ? t('errors.cantEdit') : t('errors.notCollected') });
      } else if (err.status === 404) {
        setError({ text: editing ? t('errors.cantEdit') : t('errors.notFound') });
      } else if (err.status === 400) {
        const field = err.details.find((d) => d.field === 'rating' || d.field === 'body')?.field;
        setError(field === 'rating' ? { text: t('form.chooseStars'), field: 'rating' } : field === 'body' ? { text: t('form.tooLong'), field: 'body' } : { text: t('errors.failed') });
      } else if (err.status === 429) {
        setError({ text: t('errors.tooMany') });
      } else if (err.status === 401) {
        setError({ text: t('errors.SESSION_REQUIRED') });
      } else {
        setError({ text: t('errors.failed') });
      }
    } finally {
      setBusy(false);
    }
  }

  const titleId = `${id}-title`;
  return (
    <section className={`${u.card} ${r.formCard}`} aria-labelledby={titleId}>
      <div className={r.formHead}>
        <h2 id={titleId} className={u.h3} dir="auto">
          {editing ? t('editLabel') : t('form.title', { name: businessName })}
        </h2>
        {!editing && <span className={u.pill}>{t('form.optional')}</span>}
      </div>

      <StarInput
        name={`${id}-rating`}
        value={rating}
        disabled={busy}
        errorId={error?.field === 'rating' ? `${id}-error` : undefined}
        onChange={(n) => {
          changed();
          setRating(n);
        }}
      />

      <div className={u.field}>
        <label htmlFor={`${id}-body`} className={u.label}>
          {t('form.bodyLabel')}
        </label>
        <textarea
          id={`${id}-body`}
          className={r.textarea}
          value={body}
          rows={4}
          maxLength={MAX_BODY}
          dir="auto"
          autoComplete="off"
          enterKeyHint="enter"
          placeholder={t('form.placeholder')}
          disabled={busy}
          aria-invalid={error?.field === 'body' || undefined}
          aria-describedby={error?.field === 'body' ? `${id}-error` : undefined}
          onChange={(e) => {
            changed();
            setBody(e.target.value);
          }}
        />
        {body.length > 2500 && (
          <span className={`${u.caption} ${u.muted} ${r.counter}`} aria-live="polite">
            {t('form.counter', { count: body.length.toLocaleString('en-US') })}
          </span>
        )}
      </div>

      {REFUNDED.has(order.financialStatus ?? '') && <p className={`${u.small} ${u.muted}`}>{t('form.refundNote')}</p>}
      <ShownAs />
      {editing && <p className={`${u.caption} ${u.muted}`}>{t('form.keepsVersions')}</p>}

      {error && (
        <p id={`${id}-error`} className={u.error} role="alert">
          {error.text}
        </p>
      )}

      <div className={r.formActions}>
        <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy || !rating} aria-busy={busy || undefined} onClick={() => void submit()}>
          {busy ? (editing ? t('form.saving') : t('form.posting')) : editing ? t('form.save') : t('form.post')}
        </button>
        {onCancel && (
          <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} disabled={busy} onClick={onCancel}>
            {t('form.cancel')}
          </button>
        )}
      </div>
    </section>
  );
}

/** "Shown as Demo Visitor, with 'Bought here'." and an inline way to change the name (PATCH /v1/me). */
function ShownAs() {
  const t = useT(reviewsCopy);
  const { me, refresh } = useSession();
  const id = useId().replace(/:/g, '');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  const current = me?.displayName?.trim() || '';

  async function save() {
    const next = value.trim();
    if (!next) {
      setError(t('name.empty'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.patch('/me', { displayName: next.slice(0, 120) });
      await refresh();
      setEditing(false);
      setSavedNote(true);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 400 ? t('name.empty') : t('errors.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <div className={r.nameBox}>
        <label htmlFor={`${id}-name`} className={u.label}>
          {t('name.label')}
        </label>
        <input
          id={`${id}-name`}
          className={u.input}
          value={value}
          maxLength={120}
          autoComplete="nickname"
          enterKeyHint="done"
          dir="auto"
          autoFocus
          aria-describedby={`${id}-hint`}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void save();
            }
          }}
        />
        <span id={`${id}-hint`} className={u.hint}>
          {t('name.hint')}
        </span>
        {error && (
          <p className={u.error} role="alert">
            {error}
          </p>
        )}
        <div className={r.nameActions}>
          <button type="button" className={`${u.btn} ${u.btnSmall}`} disabled={busy} aria-busy={busy || undefined} onClick={() => void save()}>
            {busy ? t('name.saving') : t('name.save')}
          </button>
          <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`} disabled={busy} onClick={() => setEditing(false)}>
            {t('name.cancel')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <p className={`${u.small} ${u.muted} ${r.shownAs}`}>
      <span>{t('form.shownAs', { name: current || '…' })}</span>{' '}
      <button
        type="button"
        className={`${u.textButton} ${r.inlineAction}`}
        onClick={() => {
          setValue(current);
          setSavedNote(false);
          setEditing(true);
        }}
      >
        {t('form.changeName')}
      </button>
      {savedNote && (
        <span className={u.srOnly} role="status">
          {t('name.saved')}
        </span>
      )}
    </p>
  );
}

interface ShownReviewProps {
  review: MyReview;
  businessId: string;
  businessName: string;
  onEdit: () => void;
}

/** After posting or editing: the review as posted, Edit, and two separate choices (follow, news) that start off. */
function ThanksCard({ review, businessId, businessName, updated, onEdit }: ShownReviewProps & { updated: boolean }) {
  const t = useT(reviewsCopy);
  const [newsOpen, setNewsOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const hidden = review.status === 'HIDDEN';

  // The form (and its button) just went away: move focus to the outcome so keyboard and screen reader users land here.
  useEffect(() => {
    heading.current?.focus();
  }, [review.id, updated]);

  return (
    <section className={`${u.card} ${r.formCard}`} aria-labelledby="review-thanks-title">
      <div className={r.thanksHead}>
        <span className={r.thanksIcon} aria-hidden="true">
          <IconCheckCircle size={22} />
        </span>
        <h2 id="review-thanks-title" ref={heading} tabIndex={-1} className={`${u.h3} ${r.focusTarget}`}>
          {updated ? t('thanks.updated') : t('thanks.title')}
        </h2>
      </div>
      <ReviewBody review={review} onEdit={onEdit} />
      <p className={`${u.small} ${u.muted}`}>{hidden ? t('thanks.hidden') : t('thanks.live', { name: businessName })}</p>
      {!hidden && (
        <Link href={`/businesses/${businessId}#reviews`} className={`${u.textButton} ${r.inlineAction}`}>
          {t('see')}
        </Link>
      )}
      <div className={r.stay}>
        <p className={`${u.small} ${u.muted}`}>{t('thanks.stay')}</p>
        <FollowButton businessId={businessId} businessName={businessName} variant="secondary" newsSource="customer-web/after-review" />
        <button type="button" className={`${u.textButton} ${r.inlineAction}`} onClick={() => setNewsOpen(true)}>
          {t('thanks.getNews', { name: businessName })}
        </button>
      </div>
      <NewsSheet
        open={newsOpen}
        onClose={() => setNewsOpen(false)}
        sender={{ kind: 'BUSINESS', businessId, name: businessName }}
        source="customer-web/after-review"
      />
    </section>
  );
}

/** A review written earlier, read back with its moderation state and the shop's reply. */
function YourReview({ review, businessId, businessName, onEdit }: ShownReviewProps) {
  const t = useT(reviewsCopy);
  const removed = review.status === 'REMOVED_BY_AUTHOR';
  const reply = replyText(review);
  return (
    <section className={`${u.card} ${r.formCard}`} aria-labelledby="your-review-title">
      <h2 id="your-review-title" className={u.h3}>
        {t('mine.title')}
      </h2>
      <ReviewBody review={review} onEdit={removed ? undefined : onEdit} />
      {review.status === 'HIDDEN' && <p className={`${u.small} ${u.muted}`}>{t('thanks.hidden')}</p>}
      {removed && <p className={`${u.small} ${u.muted}`}>{t('mine.removed')}</p>}
      {reply && (
        <div className={r.reply}>
          <p className={r.replyLabel}>{t('replyFrom', { name: businessName })}</p>
          <p className={r.body} dir="auto">
            {reply}
          </p>
        </div>
      )}
      {review.status === 'PUBLISHED' && (
        <Link href={`/businesses/${businessId}#reviews`} className={`${u.textButton} ${r.inlineAction}`}>
          {t('see')}
        </Link>
      )}
    </section>
  );
}

function ReviewBody({ review, onEdit }: { review: MyReview; onEdit?: () => void }) {
  const t = useT(reviewsCopy);
  const body = review.body?.trim();
  return (
    <div className={r.mine}>
      <div className={r.mineHead}>
        <Stars value={review.rating} size={18} />
        {onEdit && (
          <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnSmall} ${r.editButton}`} onClick={onEdit} aria-label={t('editLabel')}>
            {t('edit')}
          </button>
        )}
      </div>
      {body && (
        <p className={r.body} dir="auto">
          {body}
        </p>
      )}
      {review.purchaseRefunded && <span className={`${u.pill} ${r.refundPill}`}>{t('refunded')}</span>}
    </div>
  );
}

/** "Rate your visit" on an orders-list row that can still be reviewed. Neutral: no colour, no incentive. */
export function RateYourVisitPill({ order }: { order: Pick<ReviewableOrder, 'canReview'> }) {
  const t = useT(reviewsCopy);
  if (!order.canReview) return null;
  return <span className={u.pill}>{t('pill')}</span>;
}
