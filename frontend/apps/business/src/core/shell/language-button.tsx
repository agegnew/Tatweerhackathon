'use client';

// "العربية" / "English" switch. The choice is saved in the shared liwa_locale cookie (all three apps), the page flips
// direction at once, and the session provider saves it to the account when signed in.
import { useLanguageSwitch } from '@liwa/i18n';
import { cx } from '@liwa/ui';
import s from './shell.module.css';

export function LanguageButton({ className }: { className?: string }) {
  const { other, label, ariaLabel, toggle } = useLanguageSwitch();
  return (
    <button type="button" className={cx(s.langButton, className)} onClick={toggle} lang={other} aria-label={ariaLabel}>
      {label}
    </button>
  );
}
