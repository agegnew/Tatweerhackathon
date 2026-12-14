'use client';

// "Confirm it's you" before a sensitive action (refunds need recent authentication: 401 RECENT_AUTH_REQUIRED).
// Sends a STEP_UP code to the identifier used at sign-in, verifies it, then calls onConfirmed so the caller retries
// with the same Idempotency-Key. The demo inbox code is offered exactly like on the sign-in page.
import { useState } from 'react';
import { useDescribeError, useLocale, useT } from '@liwa/i18n';
import { Button, Dialog, Field, Input, Notice } from '@liwa/ui';
import { authCopy } from './copy';
import { demoCodeFor, looksValid, rememberedIdentifier, requestOtp, verifyOtp } from './otp';
import a from './auth.module.css';

export function StepUpDialog({ open, onClose, onConfirmed }: { open: boolean; onClose: () => void; onConfirmed: () => void }) {
  if (!open) return null;
  return <StepUpBody onClose={onClose} onConfirmed={onConfirmed} />;
}

function StepUpBody({ onClose, onConfirmed }: { onClose: () => void; onConfirmed: () => void }) {
  const t = useT(authCopy);
  const describe = useDescribeError();
  const { locale } = useLocale();
  const [remembered] = useState(rememberedIdentifier);
  const [identifier, setIdentifier] = useState(remembered);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);

  async function send() {
    if (!looksValid(identifier)) {
      setError(new Error(t('identifierInvalid')));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const res = await requestOtp(identifier, 'STEP_UP');
      setChallengeId(res.challengeId);
      setDemoCode(await demoCodeFor(identifier));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(value = code) {
    if (!challengeId || value.trim().length < 4) return;
    setBusy(true);
    setError(undefined);
    try {
      await verifyOtp(challengeId, value, locale);
      onConfirmed();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  const message = error instanceof Error && !('status' in error) ? error.message : error ? (describe(error)?.title ?? null) : null;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('stepUp.title')}
      description={remembered ? t('stepUp.body', { destination: '\u2068' + remembered + '\u2069' }) : t('stepUp.bodyNoIdentifier')}
      size="s"
      dismissible={!busy}
      footer={
        challengeId ? (
          <Button variant="primary" block loading={busy} loadingLabel={t('stepUp.confirming')} onClick={() => void confirm()}>
            {t('stepUp.confirm')}
          </Button>
        ) : (
          <Button variant="primary" block loading={busy} onClick={() => void send()}>
            {t('stepUp.send')}
          </Button>
        )
      }
    >
      <div className={a.form}>
        {message && (
          <Notice tone="danger" live>
            {message}
          </Notice>
        )}
        {!challengeId && !remembered && (
          <Field label={t('identifier')} required>
            <Input type="text" inputMode="email" autoComplete="username" dir="ltr" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
          </Field>
        )}
        {challengeId && demoCode && (
          <div className={a.demoCode} role="status">
            <span>
              <span className={a.demoLabel}>{t('demoCode')}</span>
              <strong className={a.demoValue} dir="ltr">
                {demoCode}
              </strong>
            </span>
            <Button
              variant="green"
              size="s"
              disabled={busy}
              onClick={() => {
                setCode(demoCode);
                void confirm(demoCode);
              }}
            >
              {t('useCode')}
            </Button>
          </div>
        )}
        {challengeId && (
          <Field label={t('code')} required>
            <Input
              className={a.code}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              dir="ltr"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void confirm();
              }}
            />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
