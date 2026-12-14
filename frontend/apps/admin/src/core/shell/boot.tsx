'use client';

// The first screen while the session is checked (design §4.1): mark + spinner + "Checking your access…"; after 8 s it
// adds "This is taking longer than usual." and Try again. BootScreen is also the static fallback of the root layout.
import { useEffect, useState } from 'react';
import { useT } from '@liwa/i18n';
import { BrandMark, Button, Spinner } from '@liwa/ui';
import { coreCopy } from '../copy';
import s from './shell.module.css';

export function BootScreen() {
  return (
    <div className={s.gate}>
      <div className={s.gateInner}>
        <BrandMark app="admin" />
        <Spinner size={24} />
      </div>
    </div>
  );
}

export function AccessGate({ onRetry }: { onRetry?: () => void }) {
  const t = useT(coreCopy);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div className={s.gate} aria-busy="true">
      <div className={s.gateInner}>
        <BrandMark app="admin" />
        <Spinner size={24} />
        <p role="status">{t('app.boot')}</p>
        {slow && (
          <>
            <p style={{ color: 'var(--muted)' }}>{t('app.slow')}</p>
            {onRetry && (
              <Button variant="secondary" onClick={onRetry}>
                {t('ui.retry')}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
