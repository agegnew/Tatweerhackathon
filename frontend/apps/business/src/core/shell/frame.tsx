'use client';

// Plain frame for the screens outside a business (sign-in, picker, start, invite): the Liwa Business mark, the
// language switch and a narrow column. No navigation: there is no business yet. Screens below the picker (/start,
// /invite) pass `back`: in an installed app the in-app arrow is the only way back (rulings §5).
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { BrandMark, DemoBadge, cx } from '@liwa/ui';
import { ICON_FLIP_RTL, IconChevronLeft } from '@liwa/ui/icons';
import { coreCopy } from '../copy';
import { LanguageButton } from './language-button';
import s from './shell.module.css';

export interface FrameProps {
  children: ReactNode;
  wide?: boolean;
  end?: ReactNode;
  /** In-app path of the back arrow (e.g. '/' = your businesses). No arrow without it. */
  back?: string;
  /** Accessible name of the back arrow (default "Back"). */
  backLabel?: string;
}

export function Frame({ children, wide, end, back, backLabel }: FrameProps) {
  const t = useT(coreCopy);
  return (
    <div className={s.frame}>
      <a className={s.skip} href="#main">
        {t('shell.skip')}
      </a>
      <header className={s.frameTop}>
        <div className={s.frameStart}>
          {back && (
            <Link href={back} className={s.frameBack} aria-label={backLabel ?? t('shell.back')}>
              <IconChevronLeft size={22} className={ICON_FLIP_RTL} aria-hidden="true" />
            </Link>
          )}
          <Link href="/" className={s.frameBrand} aria-label={t('brand.home')}>
            <BrandMark app="business" />
          </Link>
        </div>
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
