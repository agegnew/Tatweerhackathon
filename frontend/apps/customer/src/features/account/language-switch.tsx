'use client';

// English / العربية as a two-option radio group. setLocale() updates <html lang dir>, the shared `liwa_locale` cookie
// and every useT(); the shell's LocaleSync saves the choice to the account (PATCH /me) when signed in.
import { useRef } from 'react';
import { useLocale, type Locale } from '@liwa/i18n';
import s from './account.module.css';

/** Each language is named in itself (an autonym), so both read the same in either UI. */
const OPTIONS: ReadonlyArray<{ value: Locale; name: string }> = [
  { value: 'en', name: 'English' },
  { value: 'ar', name: 'العربية' },
];

export function LanguageSwitch({ labelledBy }: { labelledBy: string }) {
  const { locale, setLocale } = useLocale();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className={s.segmented}>
      {OPTIONS.map((o, i) => {
        const checked = o.value === locale;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            lang={o.value}
            className={s.segment}
            onClick={() => !checked && setLocale(o.value)}
            onKeyDown={(e) => {
              if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
              e.preventDefault();
              // Two options: every arrow key moves to the other one.
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? OPTIONS.length - 1 : (i + 1) % OPTIONS.length;
              refs.current[next]?.focus();
              setLocale(OPTIONS[next].value);
            }}
          >
            {o.name}
          </button>
        );
      })}
    </div>
  );
}
