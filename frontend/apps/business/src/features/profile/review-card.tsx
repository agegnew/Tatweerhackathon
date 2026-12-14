'use client';

// The review section of the profile (#review, biz-core §3.6 ReviewCard): where the business stands, the history of
// submissions with the reviewers' notes, and — for the owner, while DRAFT or REJECTED — the "Send for review" form
// (producer type, private documents, notes, confirmation). Never promises a review time or an outcome.
import { useEffect, useRef, useState } from 'react';
import type { Business } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, Checkbox, ErrorState, Field, IconButton, Notice, StatusChip, Textarea, toast } from '@liwa/ui';
import { IconCheckCircle, IconClock, IconTrash, IconUpload } from '@liwa/ui/icons';
import { api, errorCode, newIdempotencyKey, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { checkFile, uploadMedia, type UploadPhase } from '@/core/media';
import p from '@/core/page.module.css';
import { setupState } from '@/features/home';
import { PRODUCER_TYPES, profileCopy } from './copy';
import s from './profile.module.css';

interface Doc {
  key: string;
  name: string;
  state: UploadPhase | 'ready' | 'rejected' | 'failed';
  assetId?: string;
  reason?: string;
  error?: unknown;
}

const MAX_DOCS = 10;

export function ReviewCard() {
  const t = useT(profileCopy);
  const fmt = useFormat();
  const biz = useBusiness();
  const { status, needsChanges, verifications, can } = biz;
  const latest = verifications?.[0];
  const canRead = can('business.verification.read');

  let summary: string;
  if (status === 'PENDING_REVIEW') {
    const sent = verifications?.find((v) => v.status === 'SUBMITTED')?.submittedAt;
    summary = sent ? t('review.pending', { date: fmt.date(sent) }) : t('review.pendingNoDate');
  } else if (status === 'REJECTED') {
    summary = latest?.reason ? t('review.rejected', { reason: latest.reason }) : t('review.rejectedNoReason');
  } else if (needsChanges) {
    summary = latest?.reason ? t('review.changes', { reason: latest.reason }) : t('review.changesNoReason');
  } else if (status === 'VERIFIED') {
    const approved = verifications?.find((v) => v.status === 'APPROVED')?.reviewedAt;
    summary = approved ? t('review.verifiedOn', { date: fmt.date(approved) }) : t('review.verified');
  } else if (status === 'SUSPENDED') {
    summary = t('review.suspended');
  } else if (status === 'ARCHIVED') {
    summary = t('review.archived');
  } else {
    summary = t('review.draftNone');
  }

  const showForm = (status === 'DRAFT' || status === 'REJECTED') && can('business.verification.submit');

  return (
    <section className={p.card} id="review" aria-labelledby="review-title" tabIndex={-1}>
      <div className={p.rowBetween}>
        <h2 id="review-title" className={p.cardTitle}>
          {t('review.title')}
        </h2>
        <StatusChip family="Business" value={status} />
      </div>
      <p dir="auto" className={status === 'REJECTED' ? p.danger : p.muted}>
        {summary}
      </p>

      {canRead && verifications && verifications.length > 0 && (
        <div className={p.stackTight}>
          <h3 className={s.subTitle}>{t('review.history')}</h3>
          <ol className={s.history}>
            {verifications.map((v, i) => (
              <li key={v.id} className={s.historyItem}>
                <div className={p.rowBetween}>
                  <strong>{t('review.submission', { n: verifications.length - i })}</strong>
                  <StatusChip family="Verification" value={v.status} size="s" />
                </div>
                <p className={`${p.muted} ${p.small}`}>
                  {v.submittedAt && t('review.submitted', { date: fmt.dateTime(v.submittedAt) })}
                  {v.reviewedAt && ` · ${t('review.reviewed', { date: fmt.dateTime(v.reviewedAt) })}`}
                </p>
                {v.reason && (
                  <p dir="auto" className={s.reason}>
                    {v.reason}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {!canRead && status !== 'VERIFIED' && <p className={`${p.muted} ${p.small}`}>{t('review.noAccess')}</p>}

      {(status === 'DRAFT' || status === 'REJECTED') && !can('business.verification.submit') && (
        <p className={`${p.muted} ${p.small}`}>{t('review.form.ownerOnly')}</p>
      )}
      {showForm && <SubmitForm />}
    </section>
  );
}

function SubmitForm() {
  const t = useT(profileCopy);
  const biz = useBusiness();
  const { businessId, regionId, can } = biz;
  const { details, location } = setupState(biz);
  const intent = useIntentKey();
  const fileInput = useRef<HTMLInputElement>(null);
  const controllers = useRef(new Map<string, AbortController>());
  const [docs, setDocs] = useState<Doc[]>([]);
  const [producer, setProducer] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const map = controllers.current;
    return () => map.forEach((c) => c.abort());
  }, []);

  const update = (key: string, patch: Partial<Doc>) => setDocs((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  async function addFiles(files: FileList | null) {
    if (!files) return;
    setProblem(null);
    const room = MAX_DOCS - docs.length;
    const picked = Array.from(files);
    if (picked.length > room) setProblem(t('review.form.tooMany'));
    for (const file of picked.slice(0, Math.max(0, room))) {
      const key = newIdempotencyKey();
      const bad = checkFile(file, 'DOCUMENT');
      if (bad) {
        setDocs((list) => [...list, { key, name: file.name, state: 'rejected', reason: bad === 'type' ? t('review.form.badType') : t('review.form.tooBig') }]);
        continue;
      }
      const controller = new AbortController();
      controllers.current.set(key, controller);
      setDocs((list) => [...list, { key, name: file.name, state: 'uploading' }]);
      void uploadMedia({
        file,
        kind: 'DOCUMENT',
        businessId,
        regionId,
        signal: controller.signal,
        onPhase: (phase) => update(key, { state: phase }),
      }).then(
        (asset) => {
          controllers.current.delete(key);
          if (asset.status === 'APPROVED') update(key, { state: 'ready', assetId: asset.id });
          else if (asset.status === 'PROCESSING') update(key, { state: 'checking', assetId: asset.id });
          else update(key, { state: 'rejected', reason: asset.reason ?? undefined });
        },
        (err: unknown) => {
          controllers.current.delete(key);
          if (controller.signal.aborted) return;
          update(key, { state: 'failed', error: err });
        },
      );
    }
    if (fileInput.current) fileInput.current.value = '';
  }

  function remove(key: string) {
    controllers.current.get(key)?.abort();
    controllers.current.delete(key);
    setDocs((list) => list.filter((d) => d.key !== key));
  }

  async function submit() {
    setFailure(null);
    const ready = docs.filter((d) => d.state === 'ready' && d.assetId).map((d) => d.assetId!);
    const pending = docs.some((d) => d.state === 'uploading' || d.state === 'checking');
    const why = !details
      ? t('review.form.needDetails')
      : !location
        ? t('review.form.needLocation')
        : !producer
          ? t('review.form.needProducer')
          : pending
            ? t('review.form.waitUploads')
            : ready.length === 0
              ? t('review.form.needDocument')
              : !confirmed
                ? t('review.form.needConfirm')
                : null;
    setProblem(why);
    if (why) return;
    const body = { evidenceMediaIds: ready, producerType: producer, ...(notes.trim() ? { notes: notes.trim() } : {}) };
    setBusy(true);
    try {
      const res = await api.post<{ data: Business }>(`/businesses/${businessId}/submit-verification`, body, { idempotencyKey: intent.keyFor(body) });
      intent.reset();
      biz.setBusiness(res.data);
      await biz.reloadVerifications();
      toast.success(t('review.form.sent'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (errorCode(err) === 'INVALID_STATE_TRANSITION') {
        setProblem(t('review.form.alreadySent'));
        void biz.reloadBusiness();
      } else {
        setFailure(err);
      }
    } finally {
      setBusy(false);
    }
  }

  const canUpload = can('media.upload');

  return (
    <div className={s.submit}>
      <div className={p.stackTight}>
        <h3 className={s.subTitle}>{t('review.form.title')}</h3>
        <p className={`${p.muted} ${p.small}`}>{t('review.form.intro')}</p>
      </div>
      {(!details || !location) && <Notice tone="pending">{!details ? t('review.form.needDetails') : t('review.form.needLocation')}</Notice>}

      <fieldset className={p.radioList}>
        <legend className={p.legend}>{t('review.form.producer')}</legend>
        {PRODUCER_TYPES.map((code) => (
          <label key={code} className={p.radio}>
            <input type="radio" name="producer" value={code} checked={producer === code} onChange={() => setProducer(code)} />
            <span>{t(`producer.${code}`)}</span>
          </label>
        ))}
      </fieldset>

      <div className={p.stackTight}>
        <span className={p.legend}>{t('review.form.documents')}</span>
        <p className={`${p.muted} ${p.small}`}>{t('review.form.documentsHint')}</p>
        {docs.length > 0 && (
          <ul className={s.docs}>
            {docs.map((d) => (
              <li key={d.key} className={s.doc}>
                <span className={s.docIcon} aria-hidden="true">
                  {d.state === 'ready' ? <IconCheckCircle size={20} /> : <IconClock size={20} />}
                </span>
                <span className={s.docText}>
                  <span className={s.docName} dir="auto">
                    {d.name}
                  </span>
                  <span className={d.state === 'rejected' || d.state === 'failed' ? `${p.small} ${p.danger}` : `${p.small} ${p.muted}`} role="status">
                    {d.state === 'uploading' && t('review.form.uploading')}
                    {d.state === 'checking' && t('review.form.checking')}
                    {d.state === 'ready' && t('review.form.ready')}
                    {d.state === 'rejected' && (d.reason ? t('review.form.notAccepted', { reason: d.reason }) : t('review.form.notAcceptedNoReason'))}
                  </span>
                  {d.state === 'failed' && <ErrorState error={d.error} />}
                </span>
                <IconButton label={t('review.form.remove', { name: d.name })} onClick={() => remove(d.key)} size="s">
                  <IconTrash size={18} />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        {canUpload ? (
          <>
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              multiple
              hidden
              onChange={(e) => void addFiles(e.target.files)}
            />
            <div>
              <Button variant="secondary" iconStart={<IconUpload size={18} />} onClick={() => fileInput.current?.click()} disabled={docs.length >= MAX_DOCS}>
                {t('review.form.addDocument')}
              </Button>
            </div>
          </>
        ) : (
          <p className={`${p.muted} ${p.small}`}>{t('review.form.uploadForbidden')}</p>
        )}
      </div>

      <Field label={t('review.form.notes')} optional>
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={4000} showCount dir="auto" />
      </Field>

      <Checkbox label={t('review.form.confirm')} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />

      {problem && (
        <p className={`${p.small} ${p.danger}`} role="alert">
          {problem}
        </p>
      )}
      {failure !== null && <ErrorState error={failure} />}

      <div>
        <Button variant="primary" size="l" loading={busy} loadingLabel={t('review.form.submitting')} onClick={() => void submit()}>
          {t('review.form.submit')}
        </Button>
      </div>
    </div>
  );
}
