'use client';

// /business/[businessId]/reviews (FE-022 merchant half, biz-engage §3.1): what visitors said, the public reply, and a
// way to report abuse. There is no delete or hide control anywhere (BR-031); the intro says why.
// Data: the private review inbox (A8, includes reviews Liwa hid) when the API has it, else the public list.
import { useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { Button, EmptyState, ErrorState, PageHeader } from '@liwa/ui';
import { IconFlag, IconMegaphone, IconStar } from '@liwa/ui/icons';
import { isForbidden } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { ReviewsNotPublicError, type EngageReview } from '../shared/api';
import { engageCopy } from '../shared/copy';
import { FilterChips, ListSkeleton } from '../shared/ui';
import { reviewsCopy } from './copy';
import { ReplySheet } from './reply-sheet';
import { ReportSheet } from './report-sheet';
import { ReviewHead, ReviewLabels } from './review-parts';
import { useReviews } from './use-reviews';
import s from './reviews.module.css';

type Filter = 'needsReply' | 'replied' | 'all';
type Open = { kind: 'reply' | 'report'; review: EngageReview } | null;

export function ReviewsPage() {
  const t = useT(reviewsCopy);
  const te = useT(engageCopy);
  const f = useFormat();
  const biz = useBusiness();
  const canReply = biz.can('reviews.reply');
  const reviews = useReviews(canReply);
  const [chosen, setChosen] = useState<Filter | null>(null);
  const [open, setOpen] = useState<Open>(null);

  if (!canReply || (reviews.error && isForbidden(reviews.error))) return <NoAccess kind="section" section="reviews" />;

  const items = reviews.items;
  const loadedUnanswered = items?.filter((r) => !r.reply).length ?? 0;
  const needs = reviews.unansweredCount ?? loadedUnanswered;
  const replied = items?.filter((r) => !!r.reply).length ?? 0;
  const filter: Filter = chosen ?? (needs > 0 ? 'needsReply' : 'all');
  const shown = (items ?? []).filter((r) => (filter === 'needsReply' ? !r.reply : filter === 'replied' ? !!r.reply : true));

  const { ratingAverage, ratingCount = 0 } = biz.business;
  const summary =
    ratingCount > 0 && typeof ratingAverage === 'number' ? (
      <span className={s.summary}>
        <IconStar size={16} fill="currentColor" className={s.summaryStar} aria-hidden="true" />
        {t('summary', { count: ratingCount, avg: f.number(ratingAverage, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}
      </span>
    ) : undefined;

  const notPublic = reviews.error instanceof ReviewsNotPublicError;

  return (
    <div className={p.list}>
      <PageHeader title={t('title')} subtitle={summary} />
      <p className={s.intro}>{t('intro')}</p>

      {reviews.loading ? (
        <ListSkeleton label={t('loading')} count={3} height={170} />
      ) : notPublic ? (
        <EmptyState icon={<IconStar size={26} />} title={t('notVerifiedTitle')} body={t('notVerifiedBody')} />
      ) : reviews.error && !items ? (
        <ErrorState error={reviews.error} title={t('loadFailed')} onRetry={reviews.reload} />
      ) : items && items.length === 0 ? (
        <EmptyState icon={<IconStar size={26} />} title={t('emptyTitle')} body={t('emptyBody')} />
      ) : items ? (
        <>
          <FilterChips<Filter>
            label={t('filterLabel')}
            value={filter}
            onChange={setChosen}
            options={[
              { value: 'needsReply', label: t('filter.needsReply'), count: needs },
              { value: 'replied', label: t('filter.replied'), count: replied },
              { value: 'all', label: t('filter.all'), count: items.length },
            ]}
          />
          {reviews.nextCursor && <p className={`${p.small} ${p.muted}`}>{t('ofLoaded')}</p>}

          {shown.length === 0 ? (
            <EmptyState
              icon={<IconMegaphone size={26} />}
              title={filter === 'needsReply' ? t('allAnswered') : t('noneReplied')}
              secondaryAction={
                <Button variant="ghost" onClick={() => setChosen('all')}>
                  {t('showAll')}
                </Button>
              }
            />
          ) : (
            <ul className={s.cards}>
              {shown.map((r) => (
                <ReviewCard key={r.id} review={r} onReply={() => setOpen({ kind: 'reply', review: r })} onReport={() => setOpen({ kind: 'report', review: r })} />
              ))}
            </ul>
          )}

          {reviews.nextCursor && (
            <div className={s.more}>
              <Button variant="secondary" loading={reviews.loadingMore} onClick={() => void reviews.loadMore()}>
                {te('common.showMore')}
              </Button>
              {reviews.moreError ? <ErrorState error={reviews.moreError} onRetry={() => void reviews.loadMore()} /> : null}
            </div>
          )}
        </>
      ) : null}

      {open?.kind === 'reply' && (
        <ReplySheet
          key={open.review.id}
          review={open.review}
          onClose={() => setOpen(null)}
          onSaved={(r) => {
            reviews.replace(r);
            setOpen(null);
          }}
          onGone={(id) => {
            reviews.drop(id);
            setOpen(null);
          }}
        />
      )}
      {open?.kind === 'report' && <ReportSheet key={open.review.id} review={open.review} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ReviewCard({ review, onReply, onReport }: { review: EngageReview; onReply: () => void; onReport: () => void }) {
  const t = useT(reviewsCopy);
  const f = useFormat();
  const hidden = review.status === 'HIDDEN';
  return (
    <li className={hidden ? `${s.card} ${s.cardHidden}` : s.card}>
      <ReviewHead review={review} />
      <ReviewLabels review={review} />
      {hidden && <p className={s.hiddenNote}>{t('hiddenHelp')}</p>}
      {review.body.trim() ? (
        <p className={s.body} dir="auto">
          {review.body}
        </p>
      ) : null}
      {review.reply && (
        <div className={s.reply}>
          <span className={s.replyLabel}>{t('yourReply')}</span>
          <p className={s.replyText} dir="auto">
            {review.reply.body}
          </p>
          {review.reply.repliedAt && <span className={s.replyDate}>{t('repliedOn', { date: f.date(review.reply.repliedAt) })}</span>}
        </div>
      )}
      <div className={s.actions}>
        {review.reply ? (
          <Button variant="secondary" onClick={onReply}>
            {t('editReply')}
          </Button>
        ) : (
          <Button variant="primary" onClick={onReply}>
            {t('reply')}
          </Button>
        )}
        <Button variant="ghost" iconStart={<IconFlag size={18} />} onClick={onReport}>
          {t('report')}
        </Button>
      </div>
    </li>
  );
}

export function ReviewsPageSkeleton() {
  const t = useT(reviewsCopy);
  return (
    <div className={p.list}>
      <PageHeader title={t('title')} />
      <ListSkeleton label={t('loading')} count={3} height={170} />
    </div>
  );
}
