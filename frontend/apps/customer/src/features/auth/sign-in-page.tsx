'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, errorMessage, resetCsrf } from '@/core/api';
import { useSession } from '@/core/session';
import s from '@/core/ui/site.module.css';

const TERMS_VERSION = '2026-12-01';
const DEMO_VISITORS = ['visitor@example.invalid', 'visitor2@example.invalid'];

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
    <div className={s.wrap}>
      <div className={s.narrow} style={{ maxWidth: 480 }}>
        <div style={{ display: 'grid', gap: '0.5rem' }}>
          <h1 className={s.h1}>{challenge ? 'Enter your code' : 'Sign in to Liwa'}</h1>
          <p className={s.muted} style={{ margin: 0 }}>
            {challenge
              ? `We sent a 6-digit code to ${challenge.destination}.`
              : 'Use your email or UAE mobile number. We send you a one-time code, no password needed.'}
          </p>
        </div>

        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}

        {!challenge ? (
          <form
            className={s.panel}
            onSubmit={(e) => {
              e.preventDefault();
              void requestCode();
            }}
          >
            <label className={s.field}>
              <span className={s.label}>Email or mobile number</span>
              <input
                className={s.input}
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
            <button className={`${s.btn} ${s.btnBlock}`} type="submit" disabled={busy}>
              {busy ? 'Sending code…' : 'Send code'}
            </button>
            <div style={{ display: 'grid', gap: '0.5rem' }}>
              <span className={s.hint}>Demo visitors</span>
              <div className={s.chips}>
                {DEMO_VISITORS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={s.chip}
                    disabled={busy}
                    onClick={() => {
                      setIdentifier(d);
                      void requestCode(d);
                    }}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </form>
        ) : (
          <form
            className={s.panel}
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
          >
            {demoCode && (
              <div className={s.demoCode} role="status">
                <span>
                  Demo code <strong>{demoCode}</strong>
                </span>
                <button
                  type="button"
                  className={`${s.btn} ${s.btnSmall}`}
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
            <label className={s.field}>
              <span className={s.label}>Code</span>
              <input
                className={s.input}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{4,8}"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <button className={`${s.btn} ${s.btnBlock}`} type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            <span className={s.hint}>
              By signing in you accept the Liwa terms ({TERMS_VERSION}).{' '}
              <button type="button" className={s.linkButton} onClick={() => setChallenge(null)}>
                Use a different email or number
              </button>
            </span>
          </form>
        )}
        <p className={`${s.small} ${s.muted}`} style={{ margin: 0 }}>
          New to Liwa? Signing in with a new email creates your visitor account. <Link href="/">Back to the home page</Link>
        </p>
      </div>
    </div>
  );
}
