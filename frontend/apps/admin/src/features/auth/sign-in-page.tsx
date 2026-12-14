'use client';

// /admin/sign-in (admin-ops §3.1, design §4.7): one-time code by email or UAE mobile. `?email=` only prefills (never
// auto-submits), `?next=` must be a same-app relative path, `?expired=1` explains why the person is here. Renders with
// no session and no server-side API call (the compose healthcheck reads this page).
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useDescribeError, useLanguageSwitch, useLocale, useT } from '@liwa/i18n';
import { Button, Field, Input, Notice } from '@liwa/ui';
import { IconChevronLeft, ICON_FLIP_RTL } from '@liwa/ui/icons';
import { appUrl, safeNextPath } from '@liwa/utils';
import { useCountdown } from '@liwa/utils/hooks';
import { api } from '@/core/api';
import { useSession } from '@/core/session';
import { authCopy } from './copy';
import { demoCodeFor, looksValid, rememberIdentifier, requestOtp, TERMS_VERSION, verifyOtp } from './otp';
import a from './auth.module.css';

const DEMO_ACCOUNTS = [
  { email: 'operator@example.invalid', note: 'demoOperator' },
  { email: 'visitor@example.invalid', note: 'demoVisitor' },
] as const;

export function SignInPage() {
  const t = useT(authCopy);
  const describe = useDescribeError();
  const { locale } = useLocale();
  const lang = useLanguageSwitch();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get('next'), '/');
  const expired = params.get('expired') === '1';
  const { status, refresh } = useSession();

  const [identifier, setIdentifier] = useState(() => params.get('email') ?? '');
  const [challenge, setChallenge] = useState<{ id: string; destination: string; resendAt: number } | null>(null);
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null);
  const [error, setError] = useState<unknown>(undefined);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [resent, setResent] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const resend = useCountdown(challenge?.resendAt ?? null);

  // Already signed in (or just signed in): go on.
  useEffect(() => {
    if (status === 'ready') router.replace(next);
  }, [status, next, router]);

  async function sendCode(value = identifier, again = false) {
    const destination = value.trim();
    if (!looksValid(destination)) {
      setFieldError(t('identifierInvalid'));
      return;
    }
    setFieldError(undefined);
    setBusy('send');
    setError(undefined);
    setDemoCode(null);
    try {
      const res = await requestOtp(destination, 'LOGIN');
      setChallenge({ id: res.challengeId, destination, resendAt: Date.now() + Math.max(res.retryAfterSeconds, 0) * 1000 });
      setCode('');
      setResent(again);
      setDemoCode(await demoCodeFor(destination));
      requestAnimationFrame(() => codeRef.current?.focus());
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function signIn(value = code) {
    if (!challenge) return;
    if (value.trim().length < 4) {
      setFieldError(t('codeRequired'));
      return;
    }
    setFieldError(undefined);
    setBusy('verify');
    setError(undefined);
    try {
      await verifyOtp(challenge.id, value, locale);
      rememberIdentifier(challenge.destination);
      api.resetCsrf();
      await refresh();
      // The status effect above moves on once the session is ready.
    } catch (err) {
      setError(err);
      setBusy(null);
    }
  }

  const described = error ? describe(error) : null;

  return (
    <div className={a.page}>
      <div className={a.top}>
        <button type="button" className={a.textButton} onClick={lang.toggle} aria-label={lang.ariaLabel} lang={lang.other}>
          {lang.label}
        </button>
      </div>

      <main className={a.column} id="main">
        <div className={a.head}>
          <span className={a.mark} aria-hidden="true" lang="ar">
            ليوا
          </span>
          <h1 className={a.title}>{challenge ? t('codeTitle') : t('title')}</h1>
          <p className={a.lede}>
            {challenge ? (
              t('codeSent', { destination: '⁨' + challenge.destination + '⁩' })
            ) : (
              t('subtitle')
            )}
          </p>
        </div>

        {expired && !challenge && <Notice tone="pending">{t('expired')}</Notice>}

        {described && (
          <Notice tone="danger" live>
            {described.title}
            {described.reference ? ` ${t('ui.reference', { id: described.reference })}` : ''}
          </Notice>
        )}

        {!challenge ? (
          <form
            className={a.form}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void sendCode();
            }}
          >
            <Field label={t('identifier')} error={fieldError} required>
              <Input
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={t('identifierPlaceholder')}
              />
            </Field>
            <Button type="submit" variant="primary" size="l" block loading={busy === 'send'} loadingLabel={t('sending')}>
              {t('sendCode')}
            </Button>
          </form>
        ) : (
          <form
            className={a.form}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void signIn();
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
                  variant="green"
                  size="s"
                  disabled={busy !== null}
                  onClick={() => {
                    setCode(demoCode);
                    void signIn(demoCode);
                  }}
                >
                  {t('useCode')}
                </Button>
              </div>
            )}
            {resent && !demoCode && <Notice tone="success">{t('resent')}</Notice>}
            <Field label={t('code')} error={fieldError} required>
              <Input
                ref={codeRef}
                className={a.code}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                dir="ltr"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
            </Field>
            <Button type="submit" variant="primary" size="l" block loading={busy === 'verify'} loadingLabel={t('signingIn')}>
              {t('signIn')}
            </Button>
            <p className={a.small}>{t('terms', { version: TERMS_VERSION })}</p>
            <button
              type="button"
              className={a.textButton}
              disabled={busy !== null || (resend.secondsLeft ?? 0) > 0}
              onClick={() => void sendCode(challenge.destination, true)}
            >
              {(resend.secondsLeft ?? 0) > 0 ? t('resendIn', { time: resend.label }) : t('resend')}
            </button>
            <button
              type="button"
              className={a.textButton}
              onClick={() => {
                setChallenge(null);
                setError(undefined);
                setFieldError(undefined);
                setDemoCode(null);
              }}
            >
              <IconChevronLeft size={16} className={ICON_FLIP_RTL} /> {t('different')}
            </button>
          </form>
        )}

        {!challenge && (
          <section className={a.demo} aria-labelledby="demo-title">
            <h2 id="demo-title" className={a.demoTitle}>
              {t('demoTitle')}
            </h2>
            <p className={a.small}>{t('demoBody')}</p>
            <div className={a.demoList}>
              {DEMO_ACCOUNTS.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  className={a.demoAccount}
                  disabled={busy !== null}
                  onClick={() => {
                    setIdentifier(d.email);
                    void sendCode(d.email);
                  }}
                >
                  <span className={a.demoEmail} dir="ltr">
                    {d.email}
                  </span>
                  <span className={a.small}>{t(d.note)}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className={a.footer}>
        <a className={a.textButton} href={appUrl('customer', '/')}>
          {t('openVisitor')}
        </a>
      </footer>
    </div>
  );
}
