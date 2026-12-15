'use client';

// Reply / edit reply (biz-engage §3.1): the quoted review on top, the reply box, the tip, and "Post reply" pinned in
// the sheet footer so the keyboard never hides it. A repeat POST replaces the reply. The card is updated from the
// response; nothing is shown as posted before the 2xx.
import { useState } from 'react';
import { useT } from '@liwa/i18n';
import { Button, Field, Sheet, Textarea, toast } from '@liwa/ui';
import { useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { replyToReview, type EngageReview } from '../shared/api';
import { codeOf, statusOf, useProblem, type Problem } from '../shared/errors';
import { ProblemText } from '../shared/ui';
import { reviewsCopy } from './copy';
import { ReviewQuote } from './review-parts';
import s from './reviews.module.css';

const MAX = 3000;
const SOFT = 500;

export function ReplySheet({
  review,
  onClose,
  onSaved,
  onGone,
}: {
  review: EngageReview;
  onClose: () => void;
  onSaved: (review: EngageReview) => void;
  /** The visitor removed the review (422 INELIGIBLE): drop the card. */
  onGone: (reviewId: string) => void;
}) {
  const t = useT(reviewsCopy);
  const tc = useT();
  const { businessId } = useBusiness();
  const problemOf = useProblem();
  const editing = !!review.reply;
  const [body, setBody] = useState(review.reply?.body ?? '');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const { keyFor, reset } = useIntentKey();

  async function send(text: string) {
    try {
      return await replyToReview(businessId, review.id, text, keyFor({ reviewId: review.id, text }));
    } catch (err) {
      // Same key reused with another text (e.g. after an edit in another tab): a new intent, retried once.
      if (codeOf(err) !== 'IDEMPOTENCY_CONFLICT') throw err;
      reset();
      return replyToReview(businessId, review.id, text, keyFor({ reviewId: review.id, text, retry: true }));
    }
  }

  async function submit() {
    const text = body.trim();
    setProblem(null);
    if (!text) {
      setFieldError(t('err.blank'));
      return;
    }
    setFieldError(null);
    setBusy(true);
    try {
      const saved = await send(text);
      reset();
      onSaved({
        ...review,
        ...saved,
        status: saved.status ?? review.status,
        reply: { body: saved.reply?.body ?? text, repliedAt: review.reply?.repliedAt ?? new Date().toISOString() },
      });
      toast.success(editing ? t('replyUpdated') : t('replyPosted'));
    } catch (err) {
      const code = codeOf(err);
      if (code === 'INELIGIBLE') {
        toast.info(t('err.removed'));
        onGone(review.id);
        return;
      }
      if (code === 'VALIDATION_ERROR') {
        setFieldError(t('err.blank'));
        return;
      }
      setProblem(problemOf(err, { PERMISSION_DENIED: t('err.permission'), NOT_FOUND: t('err.gone') }) ?? (statusOf(err) === 404 ? { text: t('err.gone') } : null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      dismissible={!busy}
      title={editing ? t('replyEditTitle') : t('replyTitle', { name: review.authorDisplayName })}
      footer={
        <div className={s.sheetActions}>
          <Button variant="primary" block size="l" loading={busy} onClick={() => void submit()}>
            {editing ? t('saveReply') : t('postReply')}
          </Button>
          <Button variant="ghost" block disabled={busy} onClick={onClose}>
            {tc('ui.cancel')}
          </Button>
        </div>
      }
    >
      <div className={s.sheetBody}>
        <ReviewQuote review={review} />
        <Field label={t('replyLabel')} error={fieldError ?? undefined} hint={body.length > SOFT ? t('replyLong', { count: body.length }) : undefined}>
          <Textarea
            data-autofocus
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={MAX}
            rows={5}
            dir="auto"
            enterKeyHint="enter"
            autoComplete="off"
          />
        </Field>
        <p className={s.tip}>{t('replyTip')}</p>
        <ProblemText problem={problem} />
      </div>
    </Sheet>
  );
}
