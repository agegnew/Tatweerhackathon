'use client';

// /business/sign-in (biz-core §3.1, FE-006): email or UAE mobile → one-time code → back to `next`.
// Same flow and look as the visitor sign-in, including the demo-only "Use this code" box (shown only when the demo
// inbox answers). `?email=` prefills the field without sending anything; `?next=` must be a path of this app.
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api, getDevOtp, isApiError } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { Button, ErrorState, Field, Input, Notice } from '@liwa/ui';
import { IconChevronLeft, ICON_FLIP_RTL } from '@liwa/ui/icons';
import { formatClock, safeNextPath } from '@liwa/utils';
import { useNow } from '@liwa/utils/hooks';
import { useSession } from '@/core/session';
import { Frame } from '@/core/shell/frame';
import { authCopy } from './copy';
import a from './auth.module.css';

export const TERMS_VERSION = '2026-12-01';

/** Demo identities from the seed (biz-core §3.1). Business names are shown in the chosen language. */
export const DEMO_ACCOUNTS = [
  { email: 'owner1@example.invalid', role: 'owner', business: { en: 'Demo Palm Pantry', ar: 'مخزن النخلة التجريبي' } },
  { email: 'owner2@example.invalid', role: 'owner', business: { en: 'Demo Dune Crafts', ar: 'حِرف الكثبان التجريبية' } },
  { email: 'owner3@example.invalid', role: 'owner', business: { en: 'Demo Oasis Roastery', ar: 'محمصة الواحة التجريبية' } },
  { email: 'owner4@example.invalid', role: 'owner', business: { en: 'Demo Heritage Workshop', ar: 'ورشة التراث التجريبية' } },
  { email: 'cashier@example.invalid', role: 'staff', business: { en: 'Demo Palm Pantry', ar: 'مخزن النخلة التجريبي' } },
] as const;

/**
 * A path inside this app. Links from the other apps may carry the full `/business/...` path; Next adds the basePath
 * itself, so it is stripped here.
 */
export function safeBusinessNext(raw: string | null | undefined): string {
  const next = safeNextPath(raw, '/');
  if (next === '/business' || next.startsWith('/business/') || next.startsWith('/business?')) {
    return safeNextPath(next.slice('/business'.length) || '/', '/');
  }
  return next.startsWith('/sign-in') ? '/' : next;
}

type ErrorText = { text: string } | { error: unknown };

export function SignInPage() {
  const t = useT(authCopy);
  const { locale } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeBusinessNext(params.get('next'));
  const expired = params.get('expired') === '1';
  const { status, refresh } = useSession();
  const now = useNow();

  const [identifier, setIdentifier] = useState(() => params.get('email') ?? '');
  const [challenge, setChallenge] = useState<{ id: string; destination: string } | null>(null);
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null);
  const [problem, setProblem] = useState<ErrorText | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [resent, setResent] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);

  // Already signed in (or just signed in): go on.
  useEffect(() => {
    if (status === 'signed-in') router.replace(next);
  }, [status, next, router]);

  useEffect(() => {
    if (challenge) codeInput.current?.focus();
  }, [challenge]);

  const waitLeft = resendAt !== null && now !== null ? Math.max(0, Math.ceil((resendAt - now) / 1000)) : 0;

  function describe(err: unknown): ErrorText {
    if (!isApiError(err)) return { error: err };
    switch (err.code) {
      case 'VALIDATION_ERROR':
        return { text: t('errors.invalidContact') };
      case 'RATE_LIMITED': {
        const seconds = err.retryAfterSeconds ?? 30;
        setResendAt(Date.now() + seconds * 1000);
        return { text: t('errors.wait', { time: formatClock(seconds) }) };
      }
      case 'PROVIDER_UNAVAILABLE':
        return { text: t('errors.provider') };
      case 'OTP_INVALID':
        return { text: t('errors.otpInvalid') };
      case 'OTP_EXPIRED':
        return { text: t('errors.otpExpired') };
      case 'OTP_ATTEMPTS_EXCEEDED':
        return { text: t('errors.otpAttempts') };
      case 'ACCOUNT_UNAVAILABLE':
        return { text: t('errors.account') };
      default:
        return { error: err };
    }
  }

  async function requestCode(value = identifier, again = false) {
    const destination = value.trim();
    if (destination.length < 3) {
      setProblem({ text: t('errors.invalidContact') });
      return;
    }
    setBusy('send');
    setProblem(null);
    setDemoCode(null);
    setResent(false);
    try {
      const channel = destination.includes('@') ? 'EMAIL' : 'PHONE';
      const res = await api.post<{ data: { challengeId: string; retryAfterSeconds?: number } }>(
        '/auth/otp/request',
        { identifier: destination, channel, purpose: 'LOGIN' },
        { quiet: true },
      );
      setChallenge({ id: res.data.challengeId, destination });
      setCode('');
      setResendAt(Date.now() + (res.data.retryAfterSeconds ?? 30) * 1000);
      if (again) setResent(true);
      // Demo servers expose the code they would have sent; real ones answer 404 and the person checks their inbox.
      try {
        const inbox = await getDevOtp(destination, { quiet: true });
        setDemoCode(inbox.data.code);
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
      setProblem({ text: t('errors.otpInvalid') });
      return;
    }
    setBusy('verify');
    setProblem(null);
    try {
      await api.post('/auth/otp/verify', { challengeId: challenge.id, code: clean, termsVersion: TERMS_VERSION, locale }, { quiet: true });
      api.resetCsrf();
      const result = await refresh();
      if (result === 'signed-in') router.replace(next);
      else setBusy(null);
    } catch (err) {
      setProblem(describe(err));
      setBusy(null);
    }
  }

  const codeProblem = problem && 'text' in problem && challenge ? problem.text : null;
  const canResend = waitLeft === 0 && busy === null;

  return (
    <Frame>
      <div className={a.page}>
        <div className={a.head}>
          <span className={a.mark} aria-hidden="true" lang="ar">
            ل
          </span>
          <h1 className={a.title}>{challenge ? t('codeTitle') : t('title')}</h1>
          <p className={a.muted}>
            {challenge ? (
              t('codeSubtitle', { destination: '⁨' + challenge.destination + '⁩' })
            ) : (
              t('subtitle')
            )}
          </p>
        </div>

        {expired && !challenge && <Notice tone="pending">{t('expired')}</Notice>}

        {problem && 'error' in problem && <ErrorState error={problem.error} />}

        {!challenge ? (
          <form
            className={a.form}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void requestCode();
            }}
          >
            <Field label={t('identifier')} error={problem && 'text' in problem ? problem.text : undefined}>
              <Input
                type="text"
                inputMode="email"
                autoComplete="username"
                dir="ltr"
                required
                minLength={3}
                maxLength={320}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={t('identifierPlaceholder')}
              />
            </Field>
            <Button type="submit" variant="primary" size="l" block loading={busy === 'send'} loadingLabel={t('sending')}>
              {t('sendCode')}
            </Button>
            <p className={`${a.muted} ${a.small}`}>{t('newHere')}</p>
          </form>
        ) : (
          <form
            className={a.form}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
          >
            {demoCode && (
              <div className={a.demoCode} role="status">
                <span>
                  <span className={a.demoLabel}>{t('demoCode')}</span>
                  <strong className={a.demoValue} dir="ltr">
                    {demoCode}
                  </strong>
                </span>
                <Button
                  type="button"
                  variant="green"
                  size="s"
                  disabled={busy !== null}
                  onClick={() => {
                    setCode(demoCode);
                    void verify(demoCode);
                  }}
                >
                  {t('useCode')}
                </Button>
              </div>
            )}
            <Field label={t('code')} error={codeProblem ?? undefined}>
              <Input
                ref={codeInput}
                className={a.code}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                pattern="[0-9]{4,8}"
                maxLength={8}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <Button type="submit" variant="primary" size="l" block loading={busy === 'verify'} loadingLabel={t('signingIn')}>
              {t('signIn')}
            </Button>
            {resent && (
              <p className={`${a.muted} ${a.small}`} role="status">
                {t('newCodeSent')}
              </p>
            )}
            <div className={a.row}>
              <button
                type="button"
                className={a.textButton}
                onClick={() => {
                  setChallenge(null);
                  setProblem(null);
                  setDemoCode(null);
                }}
              >
                <IconChevronLeft size={14} className={ICON_FLIP_RTL} aria-hidden="true" />
                {t('differentContact')}
              </button>
              <button type="button" className={a.textButton} disabled={!canResend} onClick={() => void requestCode(challenge.destination, true)}>
                {waitLeft > 0 ? t('resendIn', { time: formatClock(waitLeft) }) : t('resend')}
              </button>
            </div>
            <p className={`${a.muted} ${a.small}`}>{t('terms', { version: TERMS_VERSION })}</p>
          </form>
        )}

        {!challenge && (
          <section className={a.demo} aria-labelledby="demo-title">
            <h2 id="demo-title" className={a.demoTitle}>
              {t('demoTitle')}
            </h2>
            <p className={`${a.muted} ${a.small}`}>{t('demoBody')}</p>
            <div className={a.demoList}>
              {DEMO_ACCOUNTS.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  className={a.demoAccount}
                  disabled={busy !== null}
                  onClick={() => {
                    setIdentifier(d.email);
                    void requestCode(d.email);
                  }}
                >
                  <span className={a.demoEmail} dir="ltr">
                    {d.email}
                  </span>
                  <span className={a.demoNote}>
                    {t(d.role === 'owner' ? 'demoOwner' : 'demoStaff', { business: d.business[locale] })}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        <p className={`${a.muted} ${a.small}`}>
          {t('visitorApp')}{' '}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the visitor app is another Next app: plain <a> */}
          <a href="/">{t('ui.open')}</a>
        </p>
      </div>
    </Frame>
  );
}
