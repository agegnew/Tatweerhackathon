'use client';

// Full-screen wait while the session or the business is being checked. Says what is happening, and after a few
// seconds that it is slow (never an endless spinner without words).
import { useEffect, useState } from 'react';
import { useT } from '@liwa/i18n';
import { BrandMark, Spinner } from '@liwa/ui';
import { coreCopy } from '../copy';
import s from './shell.module.css';

export function BootScreen({ label }: { label?: string }) {
  const t = useT(coreCopy);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 6000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className={s.boot} role="status" aria-live="polite">
      <BrandMark app="business" />
      <Spinner />
      <p className={s.bootCaption}>{label ?? t('boot.checking')}</p>
      {slow && <p className={s.bootCaption}>{t('boot.slow')}</p>}
    </div>
  );
}
