'use client';

// Report visible content (BR-041, cust-social §2.8): reviews and businesses here; products, posts and events from the
// discovery screens. A quiet text button opens a bottom sheet: what's wrong (one choice), optional words ("Something
// else" needs them), Send. POST /v1/reports with one Idempotency-Key per intent (a new key once the choice or words
// change). Reporting is not deletion: the content stays on screen, and the sheet says a moderator will look.
// Guests are sent to sign in and come back to the same page.
import { usePathname, useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { useSession } from '@/core/session';
import { IconCheckCircle } from '@/core/ui/icons';
import { Sheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import { reportsCopy } from './copy';
import s from './reports.module.css';

export type ReportResourceType = 'BUSINESS' | 'PRODUCT' | 'POST' | 'REVIEW' | 'EVENT';

type Reason = 'misleading' | 'abusive' | 'spam' | 'private' | 'other';
const REASONS: readonly Reason[] = ['misleading', 'abusive', 'spam', 'private', 'other'];
const MAX_REASON = 2000;

export interface ReportButtonProps {
  resourceType: ReportResourceType;
  resourceId: string;
  /** Visible text; defaults to "Report" for a review and "Report this {thing}" otherwise. */
  label?: string;
  className?: string;
}

export function ReportButton({ resourceType, resourceId, label, className }: ReportButtonProps) {
  const t = useT(reportsCopy);
  const router = useRouter();
  const path = usePathname();
  const { me } = useSession();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={`${s.trigger} ${className ?? ''}`}
        aria-label={label ? undefined : t(`triggerLabel.${resourceType}`)}
        aria-haspopup="dialog"
        onClick={() => {
          if (me) setOpen(true);
          else router.push(`/sign-in?next=${encodeURIComponent(path)}`);
        }}
      >
        {label ?? t(`trigger.${resourceType}`)}
      </button>
      {open && <ReportSheet open onClose={() => setOpen(false)} resourceType={resourceType} resourceId={resourceId} />}
    </>
  );
}

export interface ReportSheetProps {
  open: boolean;
  onClose: () => void;
  resourceType: ReportResourceType;
  resourceId: string;
}

export function ReportSheet({ open, onClose, resourceType, resourceId }: ReportSheetProps) {
  const t = useT(reportsCopy);
  const id = useId().replace(/:/g, '');
  const [reason, setReason] = useState<Reason | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  const needsText = reason === 'other';
  // The reason is sent in English so moderators read one vocabulary; the visitor's own words follow as typed.
  const label = reason ? reportsCopy.en.reasons[reason] : '';
  const room = MAX_REASON - label.length - 2;

  function change(next: { reason?: Reason; text?: string }) {
    key.current = null;
    setError(null);
    if (next.reason !== undefined) setReason(next.reason);
    if (next.text !== undefined) setText(next.text);
  }

  async function send() {
    if (busy) return;
    if (!reason) {
      setError(t('chooseFirst'));
      return;
    }
    const words = text.trim();
    if (needsText && words.length < 3) {
      setError(t('tooShort'));
      return;
    }
    const full = (words ? `${label}: ${words}` : label).slice(0, MAX_REASON);
    key.current ??= newIdempotencyKey();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ data: { accepted: boolean; reference?: string } }>(
        '/reports',
        { resourceType, resourceId, reason: full },
        { idempotencyKey: key.current },
      );
      key.current = null;
      setSent(res.data.reference ?? '');
    } catch (err) {
      if (err instanceof ApiError) {
        key.current = null;
        if (err.status === 404) setError(t('gone'));
        else if (err.status === 429) setError(t('tooMany'));
        else if (err.status === 400) setError(t('tooShort'));
        else if (err.status === 401) setError(t('errors.SESSION_REQUIRED'));
        else setError(t('errors.status.unknown'));
      } else {
        // No answer: keep the key, so trying again cannot file the report twice.
        setError(t('errors.NETWORK_ERROR'));
      }
    } finally {
      setBusy(false);
    }
  }

  if (sent !== null) {
    return (
      <Sheet
        open={open}
        onClose={onClose}
        title={t(`title.${resourceType}`)}
        size="s"
        footer={
          <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={onClose} data-autofocus>
            {t('done')}
          </button>
        }
      >
        <div className={s.thanks} role="status">
          <span className={s.thanksIcon} aria-hidden="true">
            <IconCheckCircle size={28} />
          </span>
          <p className={u.h3}>{t('thanksTitle')}</p>
          <p className={`${u.small} ${u.muted}`}>{t('thanksBody')}</p>
          {sent && (
            <p className={`${u.caption} ${u.muted}`}>
              {t('reference', { id: '' })}
              <bdi dir="ltr">{sent.slice(0, 8)}</bdi>
            </p>
          )}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t(`title.${resourceType}`)}
      size="s"
      dismissible={!busy}
      footer={
        <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy || !reason} aria-busy={busy || undefined} onClick={() => void send()}>
          {busy ? t('sending') : t('send')}
        </button>
      }
    >
      <fieldset className={s.reasons}>
        <legend className={s.legend}>{t('question')}</legend>
        {REASONS.map((r) => (
          <label key={r} className={s.reason}>
            <input type="radio" name={`${id}-reason`} value={r} checked={reason === r} onChange={() => change({ reason: r })} data-autofocus={r === 'misleading' || undefined} />
            <span>{t(`reasons.${r}`)}</span>
          </label>
        ))}
      </fieldset>
      <div className={u.field}>
        <label htmlFor={`${id}-text`} className={u.label}>
          {needsText ? t('moreRequired') : t('more')}
        </label>
        <textarea
          id={`${id}-text`}
          className={s.textarea}
          value={text}
          rows={3}
          maxLength={room}
          dir="auto"
          enterKeyHint="done"
          autoComplete="off"
          aria-required={needsText || undefined}
          aria-describedby={`${id}-hint`}
          onChange={(e) => change({ text: e.target.value })}
        />
        <span id={`${id}-hint`} className={u.hint}>
          {needsText ? t('moreHint') : t('note')}
        </span>
        {text.length > room - 200 && (
          <span className={`${u.caption} ${u.muted} ${s.count}`} aria-live="polite">
            {t('count', { count: text.length, max: room })}
          </span>
        )}
      </div>
      {needsText && <p className={`${u.small} ${u.muted}`}>{t('note')}</p>}
      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}
