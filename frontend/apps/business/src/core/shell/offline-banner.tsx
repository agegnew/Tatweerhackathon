'use client';

// Design §4.6: a calm banner while the device is offline. Buttons stay enabled; a failed request shows its own
// network error, and nothing is queued for a silent replay.
import { useSyncExternalStore } from 'react';
import { useT } from '@liwa/i18n';
import { Banner } from '@liwa/ui';
import { IconWifiOff } from '@liwa/ui/icons';
import { coreCopy } from '../copy';
import s from './shell.module.css';

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

export function OfflineBanner() {
  const t = useT(coreCopy);
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <div className={s.offline}>
      <Banner tone="pending" icon={<IconWifiOff size={18} />} role="status">
        {t('shell.offline')}
      </Banner>
    </div>
  );
}
