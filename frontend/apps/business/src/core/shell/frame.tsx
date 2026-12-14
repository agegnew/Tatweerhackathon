'use client';

// Plain frame for the screens outside a business (sign-in, picker, start, invite): the Liwa Business mark, the
// language switch and a narrow column. No navigation: there is no business yet.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { BrandMark, DemoBadge, cx } from '@liwa/ui';
import { coreCopy } from '../copy';
import { LanguageButton } from './language-button';
import s from './shell.module.css';

export function Frame({ children, wide, end }: { children: ReactNode; wide?: boolean; end?: ReactNode }) {
  const t = useT(coreCopy);
  return (
    <div className={s.frame}>
      <a className={s.skip} href="#main">
        {t('shell.skip')}
      </a>
      <header className={s.frameTop}>
        <Link href="/" className={s.frameBrand} aria-label={t('brand.home')}>
          <BrandMark app="business" />
        </Link>
        <div className={s.topActions}>
          <DemoBadge className={s.topDemo} />
          {end}
          <LanguageButton />
        </div>
      </header>
      <main id="main" tabIndex={-1} className={cx(s.frameMain, wide && s.frameMainWide)}>
        {children}
      </main>
    </div>
  );
}
