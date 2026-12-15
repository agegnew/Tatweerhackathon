'use client';

// Every admin decision carries a reason (FE-033 "reasons are required"): title, what changes and for whom, template
// chips that insert editable text, a required textarea with a live counter, then one verb button. One Idempotency-Key
// per intent: retrying the same reason reuses it (the server replays), a changed reason gets a new key.
import { useId, useRef, useState, type ReactNode } from 'react';
import { newIdempotencyKey } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { Button, Dialog, ErrorState, Field, Textarea } from '@liwa/ui';
import { coreCopy } from '../copy';
import s from './admin.module.css';

export interface ReasonDialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** One or two sentences: what changes, for whom. */
  consequence?: ReactNode;
  confirmLabel: ReactNode;
  tone?: 'primary' | 'danger' | 'green';
  /** Template sentences; a tap inserts the text, which stays editable. */
  templates?: readonly string[];
  /** Field label (default "Reason"). */
  label?: ReactNode;
  hint?: ReactNode;
  min?: number;
  max?: number;
  /** Extra step above the reason (e.g. the policy ground for hiding a review). */
  children?: ReactNode;
  /** False while that extra step is incomplete. */
  ready?: boolean;
  /** Called with the trimmed reason and this intent's key. Throw to show the error in the dialog. */
  onSubmit: (reason: string, idempotencyKey: string) => Promise<void>;
  /** Plain words for a known error code; return null to use the generic error block. */
  describeError?: (err: unknown) => ReactNode | null;
}

/** Mount it whenever; it resets each time it opens. */
export function ReasonDialog(props: ReasonDialogProps) {
  if (!props.open) return null;
  return <ReasonDialogBody {...props} />;
}

function ReasonDialogBody({
  onClose,
  title,
  consequence,
  confirmLabel,
  tone = 'primary',
  templates,
  label,
  hint,
  min = 3,
  max = 2000,
  children,
  ready = true,
  onSubmit,
  describeError,
}: ReasonDialogProps) {
  const t = useT(coreCopy);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const [touched, setTouched] = useState(false);
  const intent = useRef<{ reason: string; key: string } | null>(null);
  const hintId = useId();
  const trimmed = reason.trim();
  const tooShort = trimmed.length < min;

  async function submit() {
    setTouched(true);
    if (tooShort || !ready || busy) return;
    if (!intent.current || intent.current.reason !== trimmed) intent.current = { reason: trimmed, key: newIdempotencyKey() };
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(trimmed, intent.current.key);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const known = error ? describeError?.(error) : null;
  const fieldError = touched && tooShort ? t('reason.tooShort', { min }) : undefined;

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={consequence}
      size="m"
      dismissible={!busy}
      footer={
        <div className={s.formActions} style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('reason.back')}
          </Button>
          <Button variant={tone} loading={busy} disabled={!ready} onClick={() => void submit()}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <form
        className={s.formGrid}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {children}
        {templates && templates.length > 0 && (
          <div className={s.stack} style={{ gap: '0.4rem' }}>
            <p className={`${s.caption} ${s.muted}`}>{t('reason.templates')}</p>
            <div className={s.inline}>
              {templates.map((text) => (
                <button
                  key={text}
                  type="button"
                  className={s.template}
                  onClick={() => setReason((cur) => (cur.trim() ? `${cur.trim()} ${text}` : text).slice(0, max))}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
        <Field label={label ?? t('reason.label')} hint={hint ?? t('reason.hint')} error={fieldError} required>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onBlur={() => setTouched(true)}
            maxLength={max}
            showCount
            rows={4}
            dir="auto"
            aria-describedby={hintId}
          />
        </Field>
        <span id={hintId} className={s.srOnly}>
          {t('reason.tooShort', { min })}
        </span>
        {error !== undefined &&
          (known ? (
            <p role="alert" className={s.small} style={{ color: 'var(--danger)' }}>
              {known}
            </p>
          ) : (
            <ErrorState error={error} fieldErrorsShown={false} />
          ))}
      </form>
    </Dialog>
  );
}
