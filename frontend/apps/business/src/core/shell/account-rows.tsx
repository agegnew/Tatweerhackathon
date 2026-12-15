'use client';

// The account part of the menus: language, visitor app, sign out (More sheet, avatar sheet, desktop sidebar).
// "Open visitor app" is another app on the same origin: a plain <a href>, never next/link.
import { useState } from 'react';
import { useLanguageSwitch } from '@liwa/i18n';
import { IconExternal, IconGlobe, IconLogOut, IconUsers } from '@liwa/ui/icons';
import { useCoreT } from '../labels';
import { useSession } from '../session';
import s from './shell.module.css';

export function AccountRows({ onNavigate }: { onNavigate?: () => void }) {
  const t = useCoreT();
  const { signOut } = useSession();
  const lang = useLanguageSwitch();
  const [leaving, setLeaving] = useState(false);
  return (
    <div className={s.rows}>
      <button type="button" className={s.row} onClick={lang.toggle} aria-label={lang.ariaLabel}>
        <span className={s.rowIcon} aria-hidden="true">
          <IconGlobe size={20} />
        </span>
        <span className={s.rowText}>
          <span className={s.rowTitle}>{t('shell.language')}</span>
          <span className={s.rowSub} lang={lang.other}>
            {lang.label}
          </span>
        </span>
        <span />
      </button>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the visitor app is another Next app: plain <a> */}
      <a href="/" className={s.row} onClick={onNavigate}>
        <span className={s.rowIcon} aria-hidden="true">
          <IconExternal size={20} />
        </span>
        <span className={s.rowText}>
          <span className={s.rowTitle}>{t('shell.openVisitorApp')}</span>
        </span>
        <span />
      </a>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the hub is in the visitor app: plain <a> */}
      <a href="/demo" className={s.row} onClick={onNavigate}>
        <span className={s.rowIcon} aria-hidden="true">
          <IconUsers size={20} />
        </span>
        <span className={s.rowText}>
          <span className={s.rowTitle}>{t('shell.demoAccounts')}</span>
        </span>
        <span />
      </a>
      <button
        type="button"
        className={`${s.row} ${s.danger}`}
        disabled={leaving}
        onClick={() => {
          setLeaving(true);
          onNavigate?.();
          void signOut();
        }}
      >
        <span className={s.rowIcon} aria-hidden="true">
          <IconLogOut size={20} />
        </span>
        <span className={s.rowText}>
          <span className={s.rowTitle}>{leaving ? t('shell.signingOut') : t('shell.signOut')}</span>
        </span>
        <span />
      </button>
    </div>
  );
}
