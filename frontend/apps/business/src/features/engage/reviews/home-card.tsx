'use client';

// Home card "N reviews to answer" (biz-engage, composed by biz-core into <HomePage cards/>). Renders nothing without
// reviews.reply, while loading, on error, or when every review has a reply: Home never shows a dead card.
import { useT } from '@liwa/i18n';
import { ButtonLink } from '@liwa/ui';
import { IconStar } from '@liwa/ui/icons';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { fetchReviews } from '../shared/api';
import { reviewsCopy } from './copy';
import s from './reviews.module.css';

export function ReviewsToAnswerCard() {
  const t = useT(reviewsCopy);
  const { businessId, can } = useBusiness();
  const allowed = can('reviews.reply');
  const q = useBusinessQuery(
    allowed ? ['engage', 'reviews', 'unanswered'] : null,
    (signal) => fetchReviews(businessId, { signal, unanswered: true, limit: 100 }),
    { refetchOnFocus: true },
  );
  if (!allowed || !q.data) return null;
  const count = q.data.unansweredCount ?? q.data.items.length;
  if (count === 0) return null;
  return (
    <section className={p.card} aria-labelledby="home-reviews-title">
      <div className={p.stackTight}>
        <h2 id="home-reviews-title" className={s.homeTitle}>
          <IconStar size={20} fill="currentColor" className={s.homeIcon} aria-hidden="true" />
          {t('home.title', { count })}
        </h2>
        <p className={`${p.muted} ${p.small}`}>{t('home.body')}</p>
      </div>
      <ButtonLink href={`/${businessId}/reviews`} variant="primary" block>
        {t('home.action')}
      </ButtonLink>
    </section>
  );
}
