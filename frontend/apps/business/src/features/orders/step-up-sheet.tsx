'use client';

// "Confirm it's you" (biz-sell §4.6): a fresh one-time code for actions that need a recent sign-in (save code for a
// receipt, confirming money returned). The session stays the same, so the caller simply retries its request with the
// SAME Idempotency-Key afterwards. Demo servers expose the code they would have sent ("Use this code"), exactly like
// the sign-in page; real servers answer 404 and the person checks their inbox. Codes are never logged.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getDevOtp } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { Button, ErrorState, Field, Input, Sheet } from '@liwa/ui';
import { formatClock } from '@liwa/utils';
import { useNow } from '@liwa/utils/hooks';
import { api, errorCode, isApiError } from '@/core/api';
import { useSession } from '@/core/session';
import { readBiz } from '@/core/storage';
import { ordersCopy } from './copy';
import s from './orders.module.css';

/** Where the sign-in screen keeps the identifier it used (biz-core is asked to write it; see _requests/biz-core.md). */
const LAST_IDENTIFIER_KEY = 'lastIdentifier';

export interface StepUpSheetProps {
  open: boolean;
  onClose: () => void;
  /** Called once the code is accepted: retry the original request with its original key. */
  onVerified: () => void;
}

type Problem = { text: string } | { error: unknown } | null;

export function StepUpSheet(props: StepUpSheetProps) {
  // Mounted per opening, so every opening starts fresh (no state reset in an effect).
  if (!props.open) return null;
  return <StepUpBody {...props} />;
}

function StepUpBody({ open, onClose, onVerified }: StepUpSheetProps) {
  const t = useT(ordersCopy);
  const now = useNow();
  // Prefill the identifier the sign-in screen remembered.
  const [identifier, setIdentifier] = useState(() => readBiz(LAST_IDENTIFIER_KEY) ?? readBiz(LAST_IDENTIFIER_KEY, 'local') ?? '');
  const [challenge, setChallenge] = useState<{ id: string; destination: string } | null>(null);
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (challenge) codeRef.current?.focus();
  }, [challenge]);

  const waitLeft = resendAt !== null && now !== null ? Math.max(0, Math.ceil((resendAt - now) / 1000)) : 0;

  function describe(err: unknown): Problem {
    if (!isApiError(err)) return { error: err };
    switch (err.code) {
      case 'IDENTITY_NOT_LINKED':
      case 'VALIDATION_ERROR':
        return { text: t('stepUp.notLinked') };
      case 'OTP_INVALID':
        return { text: t('stepUp.invalid') };
      case 'OTP_EXPIRED':
        return { text: t('stepUp.expired') };
      case 'OTP_ATTEMPTS_EXCEEDED':
        return { text: t('stepUp.attempts') };
      case 'RATE_LIMITED': {
        const seconds = err.retryAfterSeconds ?? 30;
        setResendAt(Date.now() + seconds * 1000);
        return { text: t('stepUp.wait', { time: formatClock(seconds) }) };
      }
      default:
        return { error: err };
    }
  }

  async function send() {
    const destination = identifier.trim();
    if (destination.length < 3) {
      setProblem({ text: t('stepUp.notLinked') });
      return;
    }
    setBusy('send');
    setProblem(null);
    setDemoCode(null);
    try {
      const channel = destination.includes('@') ? 'EMAIL' : 'PHONE';
      const res = await api.post<{ data: { challengeId: string; retryAfterSeconds?: number } }>(
        '/auth/otp/request',
        { identifier: destination, channel, purpose: 'STEP_UP' },
        { quiet: true },
      );
      setChallenge({ id: res.data.challengeId, destination });
      setCode('');
      setResendAt(Date.now() + (res.data.retryAfterSeconds ?? 30) * 1000);
      try {
        const inbox = await getDevOtp(destination, { quiet: true });
        setDemoCode(inbox.data.purpose === 'STEP_UP' ? inbox.data.code : null);
      } catch {
        setDemoCode(null);
      }
    } catch (err) {
      setProblem(describe(err));
    } finally {
      setBusy(null);
    }
  }

  async function verify(value = code) {
    if (!challenge) return;
    const clean = value.replace(/\D/g, '');
    if (clean.length < 4) {
      setProblem({ text: t('stepUp.invalid') });
      return;
    }
    setBusy('verify');
    setProblem(null);
    try {
      await api.post('/auth/otp/verify', { challengeId: challenge.id, code: clean }, { quiet: true });
      setBusy(null);
      onVerified();
    } catch (err) {
      setProblem(describe(err));
      setBusy(null);
    }
  }

  const text = problem && 'text' in problem ? problem.text : undefined;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('stepUp.title')}
      description={t('stepUp.body')}
      variant="bottom"
      size="s"
      dismissible={busy === null}
      footer={
        challenge ? (
          <Button variant="primary" size="l" block loading={busy === 'verify'} onClick={() => void verify()}>
            {t('stepUp.verify')}
          </Button>
        ) : (
          <Button variant="primary" size="l" block loading={busy === 'send'} loadingLabel={t('stepUp.sending')} onClick={() => void send()}>
            {t('stepUp.send')}
          </Button>
        )
      }
    >
      <form
        className={s.sheetForm}
        onSubmit={(e) => {
          e.preventDefault();
          void (challenge ? verify() : send());
        }}
      >
        {!challenge ? (
          <Field label={t('stepUp.identifier')} error={text}>
            <Input
              type="email"
              inputMode="email"
              autoComplete="username"
              enterKeyHint="send"
              autoCapitalize="off"
              spellCheck={false}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              data-autofocus
            />
          </Field>
        ) : (
          <>
            <Field label={t('stepUp.code')} hint={t('stepUp.codeHint', { destination: '⁨' + challenge.destination + '⁩' })} error={text}>
              <Input
                ref={codeRef}
                inputMode="numeric"
                autoComplete="one-time-code"
                enterKeyHint="done"
                maxLength={8}
                dir="ltr"
                className={s.codeInput}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            {demoCode && (
              <div className={s.demoCode} role="status">
                <span>
                  <span className={s.demoLabel}>{t('stepUp.demoCode')}</span>{' '}
                  <strong dir="ltr" className={s.mono}>
                    {demoCode}
                  </strong>
                </span>
                <Button
                  variant="secondary"
                  size="s"
                  onClick={() => {
                    setCode(demoCode);
                    void verify(demoCode);
                  }}
                >
                  {t('stepUp.useCode')}
                </Button>
              </div>
            )}
            <Button variant="ghost" size="s" disabled={waitLeft > 0 || busy !== null} onClick={() => void send()}>
              {waitLeft > 0 ? t('stepUp.wait', { time: formatClock(waitLeft) }) : t('stepUp.resend')}
            </Button>
          </>
        )}
        {problem && 'error' in problem && <ErrorState error={problem.error} />}
      </form>
    </Sheet>
  );
}

/** Thrown (and ignored by callers) when the person closes the sheet instead of confirming. */
export class StepUpCancelled extends Error {
  override readonly name = 'StepUpCancelled';
}

export const isStepUpCancelled = (err: unknown) => err instanceof StepUpCancelled;

/**
 * Run an action that may need a recent sign-in:
 *   const stepUp = useStepUp();  await stepUp.run(() => api.post(url, body, { idempotencyKey, quiet: true }));  {stepUp.sheet}
 * Call with `quiet: true` so a 401 RECENT_AUTH_REQUIRED does not end the session view; a real SESSION_* 401 still does
 * (we re-read the session). After the code is accepted the SAME function runs again (same body, same key).
 */
export function useStepUp() {
  const { refresh } = useSession();
  const [open, setOpen] = useState(false);
  const pending = useRef<{ fn: () => Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void } | null>(null);

  const run = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        const code = errorCode(err);
        if (code === 'RECENT_AUTH_REQUIRED') {
          return new Promise<T>((resolve, reject) => {
            pending.current = { fn, resolve: resolve as (v: unknown) => void, reject };
            setOpen(true);
          });
        }
        if (code === 'SESSION_REQUIRED' || code === 'SESSION_EXPIRED') void refresh();
        throw err;
      }
    },
    [refresh],
  );

  const onVerified = useCallback(() => {
    const p = pending.current;
    pending.current = null;
    setOpen(false);
    if (p) p.fn().then(p.resolve, p.reject);
  }, []);

  const onClose = useCallback(() => {
    const p = pending.current;
    pending.current = null;
    setOpen(false);
    p?.reject(new StepUpCancelled('cancelled'));
  }, []);

  const sheet = <StepUpSheet open={open} onClose={onClose} onVerified={onVerified} />;
  return { run, sheet };
}
