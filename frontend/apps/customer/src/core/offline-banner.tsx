'use client';

// "You're offline" pill (FE-040 S2). Mount once in the app shell. Driven by useOnline() (browser status plus whether
// our own /v1 requests get an answer). After reconnecting it says "You're back online." for 3 s, then hides.
// role="status": announced politely, never steals focus.
import { useEffect, useState } from 'react';
import { defineMessages, useT } from '@liwa/i18n';
import { useOnline } from './online';
import s from './offline-banner.module.css';

const copy = defineMessages({
  en: {
    offline: "You're offline. Payments and stamps need a connection.",
    back: "You're back online.",
  },
  ar: {
    offline: 'أنت غير متصل بالإنترنت. الدفع والأختام تحتاج إلى اتصال.',
    back: 'عاد الاتصال بالإنترنت.',
  },
});

const BACK_ONLINE_MS = 3000;

function IconWifiOff() {
  return (
    <svg className={s.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="m3 3 18 18" />
      <path d="M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 4.2-2.4M19 12.9a10 10 0 0 0-2.3-1.7M2 9.4a15 15 0 0 1 4.4-2.9M22 9.4A15 15 0 0 0 10.8 5" />
      <path d="M12 20h.01" />
    </svg>
  );
}

export function OfflineBanner() {
  const online = useOnline();
  const t = useT(copy);
  const [wasOnline, setWasOnline] = useState(online);
  const [showBack, setShowBack] = useState(false);

  // Adjust state while rendering when the status flips (no effect round-trip).
  if (online !== wasOnline) {
    setWasOnline(online);
    setShowBack(online);
  }

  useEffect(() => {
    if (!showBack) return;
    const id = window.setTimeout(() => setShowBack(false), BACK_ONLINE_MS);
    return () => window.clearTimeout(id);
  }, [showBack]);

  return (
    <div className={s.banner} role="status" aria-live="polite">
      {!online ? (
        <p className={s.pill}>
          <IconWifiOff />
          {t('offline')}
        </p>
      ) : showBack ? (
        <p className={`${s.pill} ${s.online}`}>{t('back')}</p>
      ) : null}
    </div>
  );
}
