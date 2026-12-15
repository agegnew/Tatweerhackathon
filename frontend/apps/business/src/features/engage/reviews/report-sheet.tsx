'use client';

// "Report to Liwa" (biz-engage §3.1, BR-041): reason chips pre-fill the text, the text is required (3–2000), and the
// report goes to Liwa moderators. Reporting never hides anything by itself, and there is no delete or hide control.
import { useState } from 'react';
import { useT } from '@liwa/i18n';
import { Button, Field, Sheet, Textarea, toast } from '@liwa/ui';
import { useIntentKey } from '@/core/api';
import { reportContent, type EngageReview } from '../shared/api';
import { statusOf, useProblem, type Problem } from '../shared/errors';
import { ProblemText, sharedStyles as sh } from '../shared/ui';
import { reviewsCopy } from './copy';
import { ReviewQuote } from './review-parts';
import s from './reviews.module.css';

type Reason = 'offensive' | 'notCustomer' | 'personal' | 'other';
const REASONS: readonly Reason[] = ['offensive', 'notCustomer', 'personal', 'other'];
const PREFILLED: ReadonlyArray<Exclude<Reason, 'other'>> = ['offensive', 'notCustomer', 'personal'];

export function ReportSheet({ review, onClose }: { review: EngageReview; onClose: () => void }) {
  const t = useT(reviewsCopy);
  const tc = useT();
  const problemOf = useProblem();
  const [reason, setReason] = useState<Reason | null>(null);
  const [text, setText] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor } = useIntentKey();

  function choose(r: Reason) {
    setReason(r);
    // The chip fills the box only while the merchant has not written their own words.
    const own = !!text.trim() && !PREFILLED.some((x) => text === t(`reasonText.${x}`));
    if (r !== 'other' && !own) setText(t(`reasonText.${r}`));
  }

  async function submit() {
    const reasonText = text.trim();
    setProblem(null);
    if (reasonText.length < 3) {
      setFieldError(t('err.reasonShort'));
      return;
    }
    setFieldError(null);
    setBusy(true);
    try {
      const body = { resourceType: 'REVIEW' as const, resourceId: review.id, reason: reasonText };
      await reportContent(body, keyFor(body));
      toast.success(t('reported'));
      onClose();
    } catch (err) {
      setProblem(statusOf(err) === 404 ? { text: t('err.reportGone') } : problemOf(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      dismissible={!busy}
      title={t('reportTitle')}
      description={t('reportBody')}
      footer={
        <div className={s.sheetActions}>
          <Button variant="primary" block size="l" loading={busy} onClick={() => void submit()}>
            {t('reportSend')}
          </Button>
          <Button variant="ghost" block disabled={busy} onClick={onClose}>
            {tc('ui.cancel')}
          </Button>
        </div>
      }
    >
      <div className={s.sheetBody}>
        <ReviewQuote review={review} />
        <div role="group" aria-label={t('reportReason')} className={s.reasons}>
          {REASONS.map((r) => (
            <button key={r} type="button" className={sh.chip} aria-pressed={reason === r} onClick={() => choose(r)}>
              {t(`reasons.${r}`)}
            </button>
          ))}
        </div>
        <Field label={t('reportDetails')} hint={t('reportDetailsHint')} error={fieldError ?? undefined}>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} rows={4} dir="auto" autoComplete="off" />
        </Field>
        <ProblemText problem={problem} />
      </div>
    </Sheet>
  );
}
