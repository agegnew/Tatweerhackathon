'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, errorMessage, resetCsrf } from '@/core/api';
import { useSession } from '@/core/session';
import { IconChevronLeft } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import a from './auth.module.css';

const TERMS_VERSION = '2026-12-01';
export const DEMO_VISITORS = [
  { email: 'visitor@example.invalid', note: 'Has one stamp' },
  { email: 'visitor2@example.invalid', note: 'Empty passport' },
];

/** Only same-site paths, so a crafted link cannot send a signed-in visitor elsewhere. */
function safeNext(raw: string | null): string {
  return raw && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/passport';
}

export function SignInPage() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const { me, refresh } = useSession();
  const [identifier, setIdentifier] = useState(params.get('email') ?? '');
  const [challenge, setChallenge] = useState<{ id: string; destination: string } | null>(null);
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (me) router.replace(next);
  }, [me, next, router]);

  async function requestCode(id = identifier) {
    setBusy(true);
    setError('');
    setDemoCode(null);
    try {
      const destination = id.trim();
      const channel = destination.includes('@') ? 'EMAIL' : 'PHONE';
      const res = await api.post<{ data: { challengeId: string } }>('/auth/otp/request', { identifier: destination, channel, purpose: 'LOGIN' });
      setChallenge({ id: res.data.challengeId, destination });
      setCode('');
      // Demo servers expose the code they would have sent; real ones answer 404 and the visitor checks their inbox.
      try {
        const inbox = await api.get<{ data: { code: string } }>(`/dev/otp-inbox/latest?destination=${encodeURIComponent(destination)}`);
        setDemoCode(inbox.data.code);
      } catch {
        setDemoCode(null);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(value = code) {
    if (!challenge) return;
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/otp/verify', { challengeId: challenge.id, code: value.trim(), termsVersion: TERMS_VERSION, locale: 'en' });
      resetCsrf();
      await refresh();
      router.replace(next);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className={u.narrow} style={{ maxWidth: 480 }}>
      <div className={a.head}>
        <span className={a.mark} aria-hidden="true">
          <span className={u.arabic} lang="ar">
            ليوا
          </span>
        </span>
        <h1 className={u.title}>{challenge ? 'Enter your code' : 'Sign in to Liwa'}</h1>
        <p className={u.muted}>
          {challenge ? `We sent a 6-digit code to ${challenge.destination}.` : 'Use your email or UAE mobile number. We send a one-time code, so there is no password to remember.'}
        </p>
      </div>

      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}

      {!challenge ? (
        <form
          className={`${u.card} ${u.cardPad}`}
          onSubmit={(e) => {
            e.preventDefault();
            void requestCode();
          }}
        >
          <label className={u.field}>
            <span className={u.label}>Email or mobile number</span>
            <input
              className={u.input}
              type="text"
              inputMode="email"
              autoComplete="username"
              required
              minLength={3}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="you@example.com or 05X XXX XXXX"
            />
          </label>
          <button className={`${u.btn} ${u.btnBlock}`} type="submit" disabled={busy}>
            {busy ? 'Sending code…' : 'Send code'}
          </button>
        </form>
      ) : (
        <form
          className={`${u.card} ${u.cardPad}`}
          onSubmit={(e) => {
            e.preventDefault();
            void verify();
          }}
        >
          {demoCode && (
            <div className={a.demoCode} role="status">
              <span>
                <span className={`${u.caption} ${a.demoLabel}`}>Demo code</span>
                <strong className={a.demoValue}>{demoCode}</strong>
              </span>
              <button
                type="button"
                className={`${u.btn} ${u.btnGreen} ${u.btnSmall}`}
                disabled={busy}
                onClick={() => {
                  setCode(demoCode);
                  void verify(demoCode);
                }}
              >
                Use this code
              </button>
            </div>
          )}
          <label className={u.field}>
            <span className={u.label}>Code</span>
            <input
              className={`${u.input} ${a.code}`}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{4,8}"
              maxLength={8}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <button className={`${u.btn} ${u.btnBlock}`} type="submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <span className={u.hint}>By signing in you accept the Liwa terms ({TERMS_VERSION}).</span>
          <button type="button" className={u.textButton} onClick={() => setChallenge(null)} style={{ justifySelf: 'start' }}>
            <IconChevronLeft size={14} /> Use a different email or number
          </button>
        </form>
      )}

      {!challenge && (
        <section className={a.demo} aria-labelledby="demo-title">
          <h2 id="demo-title" className={u.h3}>
            Trying the demo?
          </h2>
          <p className={`${u.small} ${u.muted}`}>Sign in as a demo visitor. The code shows on screen and payments use the AirPay simulator, so no card is charged.</p>
          <div className={a.demoList}>
            {DEMO_VISITORS.map((d) => (
              <button
                key={d.email}
                type="button"
                className={a.demoVisitor}
                disabled={busy}
                onClick={() => {
                  setIdentifier(d.email);
                  void requestCode(d.email);
                }}
              >
                <span className={a.demoEmail}>{d.email}</span>
                <span className={`${u.caption} ${u.muted}`}>{d.note}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <p className={`${u.small} ${u.muted}`}>
        New to Liwa? Signing in with a new email creates your visitor account.{' '}
        <Link className={u.link} href="/">
          Back to the map
        </Link>
      </p>
    </div>
  );
}
