'use client';

// What the review team said, on Home, for a rejected business or one with requested changes (the reason comes from
// the latest review; without business.verification.read only the way forward is shown).
import { useT } from '@liwa/i18n';
import { ButtonLink, Notice } from '@liwa/ui';
import { useBusiness } from '@/core/business';
import { homeCopy } from './copy';
import h from './home.module.css';

export function ReviewNote() {
  const t = useT(homeCopy);
  const { businessId, status, needsChanges, verifications } = useBusiness();
  if (!(status === 'REJECTED' || needsChanges)) return null;
  const latest = verifications?.[0];
  const reason = latest && (latest.status === 'REJECTED' || latest.status === 'NEEDS_INFORMATION') ? latest.reason : undefined;
  return (
    <Notice tone={status === 'REJECTED' ? 'danger' : 'pending'} title={status === 'REJECTED' ? t('review.rejectedTitle') : t('review.changesTitle')}>
      <p dir="auto" className={h.noteText}>
        {reason ? t('review.reason', { reason }) : t('review.noReason')}
      </p>
      <ButtonLink href={`/${businessId}/profile#review`} variant="secondary" size="s">
        {t('review.fix')}
      </ButtonLink>
    </Notice>
  );
}
