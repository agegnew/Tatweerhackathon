'use client';

// /newsletter/new (biz-engage §3.4.1): who, how, the message with an inbox-card preview, when, then "Review", which
// creates the draft and shows the live count before anything is sent. ?draft=<id> opens the review of a saved draft,
// ?copy=<id> starts from an earlier message. Drafts cannot be edited (G5): "Change the message" discards the draft and
// keeps the text here. Nothing is called "sent" before the list says SENT.
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type MouseEvent } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, Field, Input, Notice, PageHeader, Sheet, Textarea, toast } from '@liwa/ui';
import { IconMail } from '@liwa/ui/icons';
import { isForbidden, useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { cancelNewsletter, createNewsletter, fetchNewsletters, sendNewsletter, type Newsletter } from '../shared/api';
import { currentTime, useClock } from '../shared/clock';
import { engageCopy } from '../shared/copy';
import { codeOf, detailsOf, useProblem, type Problem } from '../shared/errors';
import { isoToUaeInput } from '../shared/dates';
import { iso } from '../shared/numbers';
import { NotVerifiedNote, ProblemText, RadioRows, StepCard, sharedStyles as sh, useBeforeUnload } from '../shared/ui';
import { OfferComposerSkeleton } from '../offers/offer-composer';
import { newsletterCopy } from './copy';
import {
  AUDIENCES,
  BODY_MAX,
  BODY_SOFT,
  CHANNELS,
  SUBJECT_MAX,
  SUBJECT_SOFT,
  copyNewsletterForm,
  emptyNewsletterForm,
  sameMessage,
  validateNewsletter,
  type NewsletterErrorKey,
  type NewsletterErrors,
  type NewsletterField,
  type NewsletterForm,
} from './newsletter-form';

export function NewsletterComposerPage() {
  const t = useT(newsletterCopy);
  const biz = useBusiness();
  const search = useSearchParams();
  const now = useClock();
  const draftId = search.get('draft');
  const copyId = draftId ? null : search.get('copy');
  const canManage = biz.can('marketing.manage');
  const need = canManage && !!(draftId || copyId);
  // The list holds the draft or the message to copy (there is no GET-one route); the first page is the newest 50.
  const list = useBusinessQuery(need ? ['engage', 'newsletters'] : null, (signal) => fetchNewsletters(biz.businessId, { signal }));
  const listHref = `/${biz.businessId}/newsletter`;
  const back = <BackLink href={listHref}>{t('composer.back')}</BackLink>;

  if (!canManage || (list.error && isForbidden(list.error))) {
    return biz.can('marketing.send') ? (
      <div className={p.form}>
        <PageHeader back={back} title={t('composer.title')} />
        <Notice tone="info">{t('composer.noManage')}</Notice>
      </div>
    ) : (
      <NoAccess kind="section" section="newsletter" />
    );
  }
  if (list.error && !list.data) {
    return (
      <div className={p.form}>
        <PageHeader back={back} title={t('composer.title')} />
        <ErrorState error={list.error} onRetry={list.reload} />
      </div>
    );
  }
  if (now === null || list.loading || (need && !list.data)) return <OfferComposerSkeleton />;

  const draft = draftId ? list.data?.items.find((n) => n.id === draftId && n.status === 'DRAFT') : undefined;
  const source = copyId ? list.data?.items.find((n) => n.id === copyId) : undefined;
  if (draftId && !draft) {
    return (
      <div className={p.form}>
        <PageHeader back={back} title={t('composer.draftTitle')} />
        <EmptyState
          icon={<IconMail size={26} />}
          title={t('composer.notFoundTitle')}
          body={t('composer.notFoundBody')}
          action={
            <ButtonLink href={listHref} variant="primary">
              {t('composer.back')}
            </ButtonLink>
          }
        />
      </div>
    );
  }

  const initial = draft ? copyNewsletterForm(draft) : source ? copyNewsletterForm(source) : emptyNewsletterForm();
  return <NewsletterEditor key={draftId ?? copyId ?? 'new'} initial={initial} draft={draft ?? null} now={now} listHref={listHref} />;
}

const STEP_OF: Record<NewsletterField, string> = {
  audience: 'news-who',
  subject: 'news-message',
  body: 'news-message',
  sendAt: 'news-when',
};

function NewsletterEditor({ initial, draft: savedDraft, now, listHref }: { initial: NewsletterForm; draft: Newsletter | null; now: number; listHref: string }) {
  const t = useT(newsletterCopy);
  const te = useT(engageCopy);
  const f = useFormat();
  const router = useRouter();
  const biz = useBusiness();
  const problemOf = useProblem();
  const createKey = useIntentKey();
  const actionKey = useIntentKey();
  const canSend = biz.can('marketing.send');
  const { locale } = useLocale();
  const businessName = pickText(biz.business.name, locale).text;

  const [form, setForm] = useState<NewsletterForm>(() =>
    savedDraft?.sendAt ? { ...initial, when: 'schedule', sendAt: isoToUaeInput(savedDraft.sendAt) } : initial,
  );
  const [draft, setDraft] = useState<Newsletter | null>(savedDraft);
  const [reviewing, setReviewing] = useState(!!savedDraft);
  const [attempted, setAttempted] = useState(false);
  const [serverErrors, setServerErrors] = useState<NewsletterErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sheetProblem, setSheetProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<'review' | 'send' | 'discard' | 'change' | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [baseline] = useState(() => JSON.stringify(initial));
  const dirty = JSON.stringify(form) !== baseline && !draft;
  useBeforeUnload(dirty);

  const checked = validateNewsletter(form, now);
  const errors: NewsletterErrors = { ...serverErrors, ...(attempted ? checked.errors : {}) };
  const err = (field: NewsletterField) => (errors[field] ? t(`err.${errors[field]}` as `err.${NewsletterErrorKey}`) : undefined);

  function set<K extends keyof NewsletterForm>(key: K, value: NewsletterForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setServerErrors({});
    setProblem(null);
  }

  async function review() {
    setAttempted(true);
    setProblem(null);
    setSheetProblem(null);
    const res = validateNewsletter(form, currentTime());
    if (!res.input) {
      setProblem({ text: t('err.fixFields') });
      const first = (['audience', 'subject', 'body', 'sendAt'] as const).find((k) => res.errors[k]);
      if (first) document.getElementById(STEP_OF[first])?.scrollIntoView({ block: 'start' });
      return;
    }
    if (draft && draft.status === 'DRAFT' && sameMessage(draft, res.input)) {
      setReviewing(true);
      return;
    }
    setBusy('review');
    try {
      // A changed message replaces the earlier draft of this screen (drafts cannot be edited).
      if (draft && draft.status === 'DRAFT') await cancelNewsletter(biz.businessId, draft.id, actionKey.keyFor({ cancel: draft.id }));
      actionKey.reset();
      const created = await createNewsletter(biz.businessId, res.input, createKey.keyFor(res.input));
      createKey.reset();
      setDraft(created);
      setReviewing(true);
    } catch (e) {
      const mapped: NewsletterErrors = {};
      for (const d of detailsOf(e)) {
        const field = typeof d.field === 'string' ? d.field : '';
        if (field === 'subject') mapped.subject = 'subject';
        else if (field === 'body') mapped.body = 'body';
        else if (field === 'audience') mapped.audience = 'audience';
        else if (field === 'sendAt') mapped.sendAt = d.code === 'too_far' ? 'sendAtFar' : 'sendAt';
      }
      if (Object.keys(mapped).length) {
        setServerErrors(mapped);
        setProblem({ text: t('err.fixFields') });
      } else {
        setProblem(problemOf(e));
      }
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (!draft) return;
    setBusy('send');
    setSheetProblem(null);
    try {
      const sent = await sendNewsletter(biz.businessId, draft.id, actionKey.keyFor({ send: draft.id }));
      actionKey.reset();
      setDraft(sent);
      const later = sent.sendAt && Date.parse(sent.sendAt) > currentTime() + 60_000;
      toast.success(later ? t('toast.scheduled', { date: iso(`${f.dateTime(sent.sendAt!)} ${te('uae')}`) }) : t('toast.sending'));
      router.push(listHref);
    } catch (e) {
      const code = codeOf(e);
      if (code === 'EMPTY_AUDIENCE') {
        setDraft({ ...draft, eligibleRecipientCount: 0 });
        setSheetProblem({ text: t('err.emptyAudience') });
      } else if (code === 'INVALID_STATE') {
        setSheetProblem({ text: t('err.already') });
      } else {
        setSheetProblem(problemOf(e));
      }
    } finally {
      setBusy(null);
    }
  }

  async function discard(keepText: boolean) {
    if (!draft) return;
    setBusy(keepText ? 'change' : 'discard');
    setSheetProblem(null);
    try {
      await cancelNewsletter(biz.businessId, draft.id, actionKey.keyFor({ cancel: draft.id }));
      actionKey.reset();
      setDraft(null);
      setReviewing(false);
      if (!keepText) {
        toast.success(t('toast.discarded'));
        router.push(listHref);
      }
    } catch (e) {
      setSheetProblem(codeOf(e) === 'INVALID_STATE' ? { text: t('err.already') } : problemOf(e));
    } finally {
      setBusy(null);
    }
  }

  function keepDraft() {
    toast.info(t('toast.kept'));
    router.push(listHref);
  }

  function onBack(e: MouseEvent<HTMLAnchorElement>) {
    if (!dirty) return;
    e.preventDefault();
    setLeaving(true);
  }

  const count = draft?.eligibleRecipientCount ?? 0;
  const scheduledMs = draft?.sendAt ? Date.parse(draft.sendAt) : null;
  const scheduled = scheduledMs !== null && scheduledMs > now + 60_000;
  const whenText = scheduled ? `${f.dateTime(draft!.sendAt!)} ${te('uae')}` : t('review.now');
  const readOnlyDraft = !!savedDraft && draft?.id === savedDraft.id;

  let sheetFooter;
  if (count === 0) {
    sheetFooter = (
      <div className={sh.column}>
        <Button variant="secondary" block size="l" loading={busy === 'discard'} disabled={busy !== null} onClick={() => void discard(false)}>
          {t('review.discard')}
        </Button>
        <Button variant="ghost" block disabled={busy !== null} onClick={keepDraft}>
          {t('review.keepDraft')}
        </Button>
      </div>
    );
  } else if (canSend) {
    sheetFooter = (
      <div className={sh.column}>
        <Button variant="primary" block size="l" loading={busy === 'send'} disabled={busy !== null || !biz.isVerified} onClick={() => void send()}>
          {scheduled ? t('review.scheduleFor', { date: iso(whenText) }) : t('review.sendNow')}
        </Button>
        <Button variant="ghost" block disabled={busy !== null} onClick={keepDraft}>
          {t('review.keepDraft')}
        </Button>
      </div>
    );
  } else {
    sheetFooter = (
      <ButtonLink href={listHref} variant="primary" block size="l">
        {t('review.backToList')}
      </ButtonLink>
    );
  }

  return (
    <div className={p.form} data-action-bar="">
      <PageHeader
        back={
          <BackLink href={listHref} onClick={onBack}>
            {t('composer.back')}
          </BackLink>
        }
        title={readOnlyDraft ? t('composer.draftTitle') : t('composer.title')}
      />
      <NotVerifiedNote />

      <fieldset className={sh.bareFieldset} disabled={readOnlyDraft}>
        <div className={sh.column}>
          <StepCard n={1} title={t('step.who')} id="news-who">
            <RadioRows
              legend={<span className="liwa-sr-only">{t('step.who')}</span>}
              value={form.audience}
              onChange={(v) => set('audience', v)}
              options={AUDIENCES.map((a) => ({ value: a, label: t(`audience.${a}`), help: t(`audienceHelp.${a}`) }))}
              hint={t('consentNote')}
              error={err('audience')}
            />
          </StepCard>

          <StepCard n={2} title={t('step.how')} id="news-how">
            <RadioRows
              legend={<span className="liwa-sr-only">{t('step.how')}</span>}
              value={form.channel}
              onChange={(v) => set('channel', v)}
              options={CHANNELS.map((c) => ({ value: c, label: t(`channel.${c}`), help: t(`channelHelp.${c}`) }))}
            />
          </StepCard>

          <StepCard n={3} title={t('step.message')} id="news-message">
            <Field
              label={t('field.subject')}
              error={err('subject')}
              hint={form.subject.length > SUBJECT_SOFT ? te('text.soft', { count: form.subject.length }) : undefined}
            >
              <Input value={form.subject} onChange={(e) => set('subject', e.target.value)} maxLength={SUBJECT_MAX} dir="auto" autoComplete="off" enterKeyHint="next" />
            </Field>
            <Field label={t('field.body')} error={err('body')} hint={form.body.length > BODY_SOFT ? te('text.soft', { count: form.body.length }) : undefined}>
              <Textarea value={form.body} onChange={(e) => set('body', e.target.value)} maxLength={BODY_MAX} rows={6} dir="auto" enterKeyHint="enter" />
            </Field>
            <section className={sh.preview} aria-label={t('step.preview')}>
              <p className={sh.previewLabel}>{t('preview.label')}</p>
              <div className={sh.previewCard}>
                <p className={sh.previewTitle} dir="auto">
                  {businessName}: {form.subject.trim() || t('preview.untitled')}
                </p>
                {form.body.trim() && (
                  <p className={sh.previewText} dir="auto">
                    {form.body.trim()}
                  </p>
                )}
              </div>
            </section>
          </StepCard>

          <StepCard n={4} title={t('step.when')} id="news-when">
            <RadioRows<'now' | 'schedule'>
              legend={<span className="liwa-sr-only">{t('step.when')}</span>}
              value={form.when}
              onChange={(v) => {
                set('when', v);
                if (v === 'schedule' && !form.sendAt) set('sendAt', isoToUaeInput(Math.floor((currentTime() + 2 * 60 * 60_000) / 60_000) * 60_000));
              }}
              options={[
                { value: 'now', label: t('field.sendNow') },
                { value: 'schedule', label: t('field.schedule') },
              ]}
            />
            {form.when === 'schedule' && (
              <Field label={t('field.sendAt')} hint={t('field.sendAtHint')} error={err('sendAt')}>
                <Input type="datetime-local" value={form.sendAt} onChange={(e) => set('sendAt', e.target.value)} dir="ltr" className={sh.dateInput} />
              </Field>
            )}
          </StepCard>
        </div>
      </fieldset>

      <div className={p.actionBar}>
        {problem && (
          <div className={p.actionBarText}>
            <ProblemText problem={problem} />
          </div>
        )}
        {readOnlyDraft ? (
          <>
            <ButtonLink href={`${listHref}/new?copy=${savedDraft!.id}`} variant="secondary" size="l">
              {t('action.copy')}
            </ButtonLink>
            <Button variant="primary" size="l" onClick={() => setReviewing(true)}>
              {t('action.review')}
            </Button>
          </>
        ) : (
          <Button variant="primary" size="l" loading={busy === 'review'} disabled={busy !== null} onClick={() => void review()}>
            {t('review.button')}
          </Button>
        )}
      </div>

      {draft && (
        <Sheet
          open={reviewing}
          onClose={() => setReviewing(false)}
          dismissible={busy === null}
          title={t('review.title')}
          footer={sheetFooter}
        >
          <div className={sh.column}>
            <p className={sh.previewTitle}>{t('review.reach', { count })}</p>
            {count === 0 && <p className={sh.note}>{t('review.empty')}</p>}
            {count > 0 && !canSend && <p className={sh.note}>{t('review.noSend')}</p>}
            <dl className={p.dl}>
              <div>
                <dt>{t('review.audience')}</dt>
                <dd>{t(`audience.${draft.audience}`)}</dd>
              </div>
              <div>
                <dt>{t('review.channel')}</dt>
                <dd>{t(`channel.${draft.channel === 'PUSH' ? 'IN_APP' : draft.channel}`)}</dd>
              </div>
              <div>
                <dt>{t('review.when')}</dt>
                <dd>{whenText}</dd>
              </div>
            </dl>
            <div className={sh.previewCard}>
              <p className={sh.previewTitle} dir="auto">
                {businessName}: {draft.subject}
              </p>
              <p className={sh.previewText} dir="auto">
                {draft.body}
              </p>
            </div>
            {!readOnlyDraft && (
              <Button variant="ghost" loading={busy === 'change'} disabled={busy !== null} onClick={() => void discard(true)}>
                {t('review.change')}
              </Button>
            )}
            <ProblemText problem={sheetProblem} />
          </div>
        </Sheet>
      )}

      <ConfirmSheet
        open={leaving}
        onClose={() => setLeaving(false)}
        title={te('common.unsavedTitle')}
        body={te('common.unsavedBody')}
        confirmLabel={te('common.leave')}
        cancelLabel={te('common.keepEditing')}
        tone="danger"
        onConfirm={() => {
          setLeaving(false);
          router.push(listHref);
        }}
      />
    </div>
  );
}
