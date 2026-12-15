'use client';

// "You're offline" while the browser has no connection: decisions and changes need one (reads keep the last screen).
import { useSyncExternalStore } from 'react';
import { useT } from '@liwa/i18n';
import { Banner } from '@liwa/ui';
import { coreCopy } from '../copy';
import s from './shell.module.css';

function subscribe(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

export function OfflineBanner() {
  const t = useT(coreCopy);
  const online = useOnline();
  if (online) return null;
  return (
    <div className={s.offline}>
      <Banner tone="pending" role="status">
        {t('offline.banner')}
      </Banner>
    </div>
  );
}
