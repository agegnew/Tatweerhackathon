'use client';

// /unsubscribe/[token] (cust-social §2.7): the link at the foot of every marketing email and SMS
// (`${PUBLIC_APP_BASE_URL}/unsubscribe/${token}`). No sign-in, no session: the token is the permission.
// - Nothing happens on load (mail scanners open links); one tap on "Unsubscribe" sends POST /v1/unsubscribe/{token}.
// - The request carries no cookies and no referrer; the token is never logged or stored, and this page loads no
//   third-party images or map tiles, so it cannot leak through a Referer header.
// - The API does not say which shop or channel was stopped, so the words stay general.
// It lives outside the app shell (no tab bar, no account calls): it is a landing page from a message.
import Link from 'next/link';
import { use, useState } from 'react';
import { useDescribeError, useLanguageSwitch, useT } from '@liwa/i18n';
import { instrument, notoArabic } from '@/core/fonts';
import { IconCheckCircle, IconGlobe } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { unsubscribeCopy } from './copy';
import n from './notifications.module.css';

type Outcome = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'error'; message: string };

export function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const t = useT(unsubscribeCopy);
  const describe = useDescribeError();
  const language = useLanguageSwitch();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });

  async function unsubscribe() {
    if (outcome.kind === 'busy') return;
    setOutcome({ kind: 'busy' });
    try {
      // Plain fetch on purpose: no session cookie, no CSRF round trip (the API skips CSRF here), no referrer.
      const res = await fetch(`/v1/unsubscribe/${encodeURIComponent(token)}`, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      if (res.ok) {
        setOutcome({ kind: 'done' });
        return;
      }
      let code = '';
      try {
        code = ((await res.json()) as { error?: { code?: string } }).error?.code ?? '';
      } catch {
        // No JSON body: decide by status.
      }
      if (res.status === 400 || code === 'INVALID_TOKEN_FORMAT' || code === 'VALIDATION_ERROR') setOutcome({ kind: 'error', message: t('malformed') });
      else if (res.status === 404) setOutcome({ kind: 'error', message: t('invalid') });
      else if (res.status === 429) setOutcome({ kind: 'error', message: t('rateLimited') });
      else setOutcome({ kind: 'error', message: describe({ status: res.status, code })?.title ?? t('invalid') });
    } catch (err) {
      setOutcome({ kind: 'error', message: describe(err)?.title ?? '' });
    }
  }

  const done = outcome.kind === 'done';
  const busy = outcome.kind === 'busy';

  return (
    <div className={`${u.shell} ${instrument.variable} ${notoArabic.variable} ${n.unsubShell}`}>
      <header className={n.unsubTop}>
        <Link href="/" className={u.brand} aria-label={t('brand')}>
          <span className={u.brandArabic} lang="ar" dir="rtl">
            ليوا
          </span>
          <span lang="en">Liwa</span>
        </Link>
        <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnSmall} ${n.unsubLang}`} onClick={language.toggle} title={language.ariaLabel}>
          <IconGlobe size={18} />
          <span lang={language.other}>{language.label}</span>
        </button>
      </header>

      <main className={n.unsubMain}>
        <section className={`${u.card} ${n.unsubCard}`} aria-live="polite">
          {done ? (
            <>
              <span className={n.unsubIcon} aria-hidden="true">
                <IconCheckCircle size={30} />
              </span>
              <h1 className={u.title}>{t('doneTitle')}</h1>
              <p className={u.muted}>{t('doneBody')}</p>
              <div className={n.unsubActions}>
                <Link href="/notifications/settings" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`}>
                  {t('manage')}
                </Link>
                <Link href="/" className={`${u.textButton} ${n.unsubLink}`}>
                  {t('goToLiwa')}
                </Link>
              </div>
            </>
          ) : (
            <>
              <h1 className={u.title}>{t('title')}</h1>
              <p className={u.muted}>{t('body')}</p>
              {outcome.kind === 'error' && outcome.message && (
                <p className={u.error} role="alert">
                  {outcome.message}
                </p>
              )}
              <div className={n.unsubActions}>
                <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={() => void unsubscribe()} disabled={busy} aria-busy={busy || undefined}>
                  {busy ? t('busy') : t('action')}
                </button>
                <Link href="/notifications/settings" className={`${u.textButton} ${n.unsubLink}`}>
                  {t('manage')}
                </Link>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
