'use client';

// One public review: stars, the chosen display name (never a phone or address), the date, how the purchase was
// confirmed, a "Refunded" label when the purchase was refunded later (the review is never hidden for it), the words
// as plain text, the shop's reply, and Report.
import { useFormat, useT } from '@liwa/i18n';
import u from '@/core/ui/ui.module.css';
import { ReportButton } from '@/features/reports';
import { reviewsCopy } from './copy';
import { replyText, type Review } from './reviews-api';
import r from './reviews.module.css';
import { Stars } from './stars';

const ASSURANCES = new Set(['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED']);

export function useAssuranceLabel() {
  const t = useT(reviewsCopy);
  return (assurance: string) =>
    ASSURANCES.has(assurance) ? t(`assurance.${assurance as 'MERCHANT_CONFIRMED' | 'PROVIDER_VERIFIED' | 'SIMULATED'}`) : t('assurance.other');
}

export interface ReviewCardProps {
  review: Review;
  /** The shop's name, for "Reply from …". */
  businessName: string;
  /** Hide Report (e.g. the author's own review). */
  reportable?: boolean;
}

export function ReviewCard({ review, businessName, reportable = true }: ReviewCardProps) {
  const t = useT(reviewsCopy);
  const f = useFormat();
  const assurance = useAssuranceLabel();
  const reply = replyText(review);
  const body = review.body?.trim();
  return (
    <article className={`${u.card} ${r.card}`}>
      <header className={r.cardHead}>
        <Stars value={review.rating} />
        <span className={r.byline}>
          <span className={r.author} dir="auto">
            {review.authorDisplayName}
          </span>
          <span aria-hidden="true"> · </span>
          <time dateTime={review.createdAt}>{f.date(review.createdAt)}</time>
        </span>
      </header>
      <div className={r.assuranceRow}>
        <span className={`${u.caption} ${u.muted}`}>{assurance(review.assurance)}</span>
        {review.purchaseRefunded && <span className={`${u.pill} ${r.refundPill}`}>{t('refunded')}</span>}
      </div>
      {review.purchaseRefunded && <p className={`${u.caption} ${u.muted}`}>{t('refundedNote')}</p>}
      {body && (
        <p className={r.body} dir="auto">
          {body}
        </p>
      )}
      {reply && (
        <div className={r.reply}>
          <p className={r.replyLabel}>{t('replyFrom', { name: businessName || t('theShop') })}</p>
          <p className={r.body} dir="auto">
            {reply}
          </p>
        </div>
      )}
      {reportable && (
        <div className={r.cardFoot}>
          <ReportButton resourceType="REVIEW" resourceId={review.id} />
        </div>
      )}
    </article>
  );
}
