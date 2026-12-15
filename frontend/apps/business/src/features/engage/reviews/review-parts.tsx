'use client';

// Small pieces of a review: the star rating (words for screen readers), the purchase labels and the quoted review
// used at the top of the reply and report sheets.
import { useT } from '@liwa/i18n';
import { Badge, DateText, StatusChip } from '@liwa/ui';
import { IconStar } from '@liwa/ui/icons';
import type { EngageReview } from '../shared/api';
import { reviewsCopy } from './copy';
import s from './reviews.module.css';

export function Stars({ rating }: { rating: number }) {
  const t = useT(reviewsCopy);
  return (
    <span className={s.stars} role="img" aria-label={t('ratingOf', { n: rating })}>
      {[1, 2, 3, 4, 5].map((i) => (
        <IconStar key={i} size={16} fill={i <= rating ? 'currentColor' : 'none'} className={i <= rating ? undefined : s.starOff} />
      ))}
    </span>
  );
}

export function ReviewLabels({ review }: { review: EngageReview }) {
  const t = useT(reviewsCopy);
  return (
    <div className={s.labels}>
      <Badge tone={review.assurance === 'SIMULATED' ? 'amber' : review.assurance === 'PROVIDER_VERIFIED' ? 'green' : 'neutral'}>
        {t(`assurance.${review.assurance}`)}
      </Badge>
      {review.purchaseRefunded && <Badge tone="outline">{t('refunded')}</Badge>}
      {review.status === 'HIDDEN' && <StatusChip tone="danger" label={t('hidden')} size="s" />}
    </div>
  );
}

export function ReviewHead({ review }: { review: EngageReview }) {
  return (
    <div className={s.head}>
      <Stars rating={review.rating} />
      <span className={s.author} dir="auto">
        {review.authorDisplayName}
      </span>
      <DateText value={review.createdAt} className={s.date} />
    </div>
  );
}

export function ReviewQuote({ review }: { review: EngageReview }) {
  return (
    <div className={s.quote}>
      <ReviewHead review={review} />
      {review.body.trim() && (
        <p className={s.quoteBody} dir="auto">
          {review.body}
        </p>
      )}
    </div>
  );
}
