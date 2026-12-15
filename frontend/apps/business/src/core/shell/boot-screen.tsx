'use client';

// Launch screen while the session is first checked outside a business (sign-in, picker, start, invite): the Liwa
// Business mark, a shimmering placeholder (skeletons, not spinners: rulings §5) and what is happening; after a few
// seconds, that it is slow. Inside a business the skeleton shell is shown instead (shell-skeleton.tsx).
import { useEffect, useState } from 'react';
import { useT } from '@liwa/i18n';
import { BrandMark, Skeleton } from '@liwa/ui';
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
      <span className={s.bootBar} aria-hidden="true">
        <Skeleton width="100%" height={6} radius={999} />
      </span>
      <p className={s.bootCaption}>{label ?? t('boot.checking')}</p>
      {slow && <p className={s.bootCaption}>{t('boot.slow')}</p>}
    </div>
  );
}
