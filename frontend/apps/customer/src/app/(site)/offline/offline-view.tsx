'use client';

import { useEffect, useState } from 'react';
import { defineMessages, useT } from '@liwa/i18n';
import { safeNextPath } from '@liwa/utils';
import s from './offline.module.css';

const copy = defineMessages({
  en: {
    title: "You're offline",
    body: 'Liwa needs a connection for payments, stamps and rewards. Nothing is charged while you are offline.',
    retry: 'Try again',
    back: "You're back online. Opening the page…",
  },
  ar: {
    title: 'أنت غير متصل بالإنترنت',
    body: 'يحتاج ليوا إلى اتصال لإتمام الدفع والأختام والمكافآت. لا يُخصم أي مبلغ وأنت غير متصل.',
    retry: 'حاول مرة أخرى',
    back: 'عاد الاتصال. جارٍ فتح الصفحة…',
  },
});

/**
 * The page the visitor was trying to open (the service worker passes it as ?from=…); same-origin paths only.
 * Its fragment (the token of a scanned /pay#… or /claim#… QR) never travels in the query: it arrives as this page's
 * own fragment, so it is put back here and the visitor does not have to scan again.
 */
function readFrom(): string {
  const from = safeNextPath(new URLSearchParams(window.location.search).get('from'), '/');
  if (from.startsWith('/offline')) return '/';
  return from.includes('#') ? from : `${from}${window.location.hash}`;
}

export function OfflineView() {
  const t = useT(copy);
  // A plain link works even if the page's scripts never load: "/" in the server HTML, the real target after hydration.
  const [target, setTarget] = useState('/');
  const [reconnected, setReconnected] = useState(false);

  useEffect(() => {
    const from = readFrom();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the target comes from the URL, known only in the browser
    setTarget(from);
    // Open the page by itself once the browser reports the connection is back (only on the change, never on load,
    // so a network that looks up but is not cannot loop between this page and the failed one).
    const onOnline = () => {
      setReconnected(true);
      window.location.replace(from);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  return (
    <section className={s.screen} aria-labelledby="offline-title">
      <span className={s.badge} aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" focusable="false">
          <path d="m3 3 18 18" />
          <path d="M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.2-2.4M19 12.9a10 10 0 0 0-2.3-1.7M2 9.4a15 15 0 0 1 4.4-2.9M22 9.4A15 15 0 0 0 10.8 5" />
          <path d="M12 20h.01" />
        </svg>
      </span>
      <h1 id="offline-title" className={s.title}>{t('title')}</h1>
      <p className={s.body}>{t('body')}</p>
      <p className={s.status} role="status">
        {reconnected ? t('back') : ''}
      </p>
      <a className={s.retry} href={target}>
        {t('retry')}
      </a>
    </section>
  );
}
