'use client';

// The store page's review pieces (FE-022, cust-social §2.1):
//   RatingFact    "★ 4.0 (1 review)" in the facts row, a link to #reviews; nothing when there are no reviews
//   StoreReviews  "What visitors say": the average, the newest reviews (5 at a time) with the shop's replies
// Both read with `v=<reviews version>` after the visitor's own review, so it shows at once despite the 60 s cache.
// A business that is not public (404) hides the section: the page already says so.
import { useEffect, useRef } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { ApiError } from '@/core/api';
import { IconStar } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { usePaged } from '@/features/notifications';
import { ErrorNote, Skeletons } from '@/features/pay';
import { reviewsCopy } from './copy';
import { ReviewCard } from './review-card';
import { useReviewsVersion, type Review } from './reviews-api';
import r from './reviews.module.css';
import { Stars } from './stars';

interface RatingSummary {
  ratingAverage: number | null;
  ratingCount: number;
}

/** The shop's average and count from GET /businesses/{id} (the same URL as the store page reads, so the browser cache serves both). */
export function useRatingSummary(businessId: string): { summary: RatingSummary | undefined; error: unknown } {
  const v = useReviewsVersion();
  const res = useApi<{ data: RatingSummary }>(`/businesses/${encodeURIComponent(businessId)}${v ? `?v=${v}` : ''}`);
  return { summary: res.data?.data, error: res.error };
}

function useAverage() {
  const f = useFormat();
  return (avg: number) => f.number(avg, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export interface RatingFactProps {
  businessId: string;
  className?: string;
}

export function RatingFact({ businessId, className }: RatingFactProps) {
  const t = useT(reviewsCopy);
  const average = useAverage();
  const { summary } = useRatingSummary(businessId);
  if (!summary || !summary.ratingCount || summary.ratingAverage === null) return null;
  const avg = average(summary.ratingAverage);
  const count = summary.ratingCount;
  return (
    <a href="#reviews" className={`${r.fact} ${className ?? ''}`} aria-label={t('fact.label', { avg, count })}>
      <IconStar size={16} fill="currentColor" className={r.factStar} />
      <span aria-hidden="true">
        <strong>{avg}</strong> {t('fact.text', { count })}
      </span>
    </a>
  );
}

export interface StoreReviewsProps {
  businessId: string;
  /** The shop's name as the page shows it, for "Reply from …". */
  businessName: string;
}

export function StoreReviews({ businessId, businessName }: StoreReviewsProps) {
  const t = useT(reviewsCopy);
  const average = useAverage();
  const v = useReviewsVersion();
  const list = usePaged<Review>(`/businesses/${encodeURIComponent(businessId)}/reviews${v ? `?v=${v}` : ''}`, 5);
  const { summary } = useRatingSummary(businessId);
  const ref = useRef<HTMLElement>(null);
  const scrolled = useRef(false);

  // Arriving with #reviews (the rating fact, "See it on the shop page", a reply notice): the list loads after the
  // browser looked for the anchor, so scroll once it is there.
  useEffect(() => {
    if (scrolled.current || list.status === 'loading' || window.location.hash !== '#reviews' || !ref.current) return;
    scrolled.current = true;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    ref.current.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [list.status]);

  if (list.status === 'error' && list.error instanceof ApiError && list.error.status === 404) return null;

  const count = summary?.ratingCount ?? 0;
  const avg = summary?.ratingAverage;

  return (
    <section ref={ref} id="reviews" className={r.section} aria-labelledby="reviews-title">
      <h2 id="reviews-title" className={u.h2}>
        {t('section.title')}
      </h2>

      {count > 0 && typeof avg === 'number' && (
        <div className={r.summary}>
          <span className={r.summaryAverage} aria-hidden="true">
            {average(avg)}
          </span>
          <span className={r.summaryText}>
            <Stars value={avg} size={18} label={t('average', { avg: average(avg) })} />
            <span className={`${u.small} ${u.muted}`}>
              {t('section.count', { count })} · {t('section.caption')}
            </span>
          </span>
        </div>
      )}

      {list.status === 'loading' ? (
        <Skeletons heights={[96, 96]} label={t('section.loading')} />
      ) : list.status === 'error' ? (
        <ErrorNote error={list.error} message={t('section.error')} onRetry={list.reload} />
      ) : list.items.length === 0 ? (
        <p className={u.notice}>{t('section.empty')}</p>
      ) : (
        <>
          <ul className={r.list}>
            {list.items.map((review) => (
              <li key={review.id}>
                <ReviewCard review={review} businessName={businessName} />
              </li>
            ))}
          </ul>
          {list.more === 'error' && <ErrorNote message={t('section.error')} onRetry={list.loadMore} />}
          {list.hasMore && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${r.more}`} onClick={list.loadMore} disabled={list.more === 'loading'}>
              {list.more === 'loading' ? t('section.loadingMore') : t('section.more')}
            </button>
          )}
        </>
      )}
      {count === 0 && list.status === 'ready' && list.items.length > 0 && <p className={`${u.caption} ${u.muted}`}>{t('section.caption')}</p>}
    </section>
  );
}
