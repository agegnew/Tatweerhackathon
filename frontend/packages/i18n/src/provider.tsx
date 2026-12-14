'use client';

// React side of @liwa/i18n. Works in all three apps:
// - business/admin: the root layout reads the cookie on the server (inside <Suspense>) and passes `locale`, so the
//   first HTML is already in the right language;
// - customer (statically prerendered): no `locale` prop; the server renders English and the client switches to the
//   saved language right after hydration (LocaleScript has already set <html lang dir>).
// The hooks also work without <LocaleRoot> (they read the same store), so a page outside it never crashes.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useSyncExternalStore,
  type ElementType,
  type ReactNode,
} from 'react';
import {
  dirOf,
  formatAed,
  formatClock,
  formatDate,
  formatDateTime,
  formatDuration,
  formatList,
  formatNumber,
  formatPercent,
  formatRelative,
  formatTime,
  formatWallTime,
  type DateInput,
  type DateStyle,
  type Locale,
} from '@liwa/utils';
import { common, describeError, statusLabel, type CommonKey, type CommonMessages, type DescribedError, type StatusEnum } from './common';
import { pickText, translate, type Dictionary, type MessageKey, type MessageTree, type MessageVars } from './messages';
import { applyDocumentLocale, getLocaleSnapshot, onLocaleChange, setLocale, subscribeLocale } from './store';

interface LocaleContextValue {
  /** Locale the server rendered with (business/admin), used as the hydration snapshot. */
  serverLocale: Locale;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export interface LocaleRootProps {
  /** Locale read from the `liwa_locale` cookie on the server (business/admin). Omit in statically prerendered apps. */
  locale?: Locale;
  /** Runs after every switch, e.g. `(l) => signedIn && api.patch('/me', { locale: l }).catch(() => {})`. */
  onLocaleChange?: (locale: Locale) => void;
  children: ReactNode;
}

/** Mount once near the root of each app (inside <body>). Keeps <html lang dir> in sync with the chosen language. */
export function LocaleRoot({ locale, onLocaleChange: onChange, children }: LocaleRootProps) {
  const serverLocale = locale ?? 'en';
  const current = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, () => serverLocale);

  useEffect(() => {
    applyDocumentLocale(current);
  }, [current]);

  const handle = useEffectEvent((l: Locale) => onChange?.(l));
  useEffect(() => onLocaleChange((l) => handle(l)), []);

  const value = useMemo(() => ({ serverLocale }), [serverLocale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

/** Current language and direction, plus the switch. */
export function useLocale(): { locale: Locale; dir: 'ltr' | 'rtl'; setLocale: (locale: Locale) => void } {
  const ctx = useContext(LocaleContext);
  const serverLocale = ctx?.serverLocale ?? 'en';
  const locale = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, () => serverLocale);
  return { locale, dir: dirOf(locale), setLocale };
}

export type TFunction<K extends string> = (key: K, vars?: MessageVars) => string;

/**
 * Typed translator. Keys are dotted paths of the dictionary's English tree (a typo is a compile error), plus every
 * common key (`ui.*`, `errors.*`, `status.*`, `time.*`, `role.*`, `method.*`).
 *
 *   const copy = defineMessages({ en: { title: 'Sell', items: { one: '{count} item', other: '{count} items' } },
 *                                 ar: { title: 'البيع', items: { one: 'منتج واحد', two: 'منتجان', few: '{count} منتجات', many: '{count} منتجًا', other: '{count} منتج' } } });
 *   const t = useT(copy);  t('title');  t('items', { count: 3 });  t('ui.retry');
 */
export function useT(): TFunction<CommonKey>;
export function useT<E extends MessageTree>(dict: Dictionary<E>): TFunction<MessageKey<E> | CommonKey>;
export function useT<E extends MessageTree>(dict?: Dictionary<E>): TFunction<string> {
  const { locale } = useLocale();
  return useCallback(
    (key: string, vars?: MessageVars) => translate(dict ? [dict, common] : [common], locale, key, vars),
    [dict, locale],
  );
}

export interface Formatters {
  locale: Locale;
  /** Fils → "AED 200.00" / "‏200.00 د.إ.‏". Display only. */
  money: (minor: number) => string;
  number: (value: number, opts?: Intl.NumberFormatOptions) => string;
  percent: (fraction: number, maximumFractionDigits?: number) => string;
  date: (value: DateInput | null | undefined, style?: DateStyle) => string;
  time: (value: DateInput | null | undefined) => string;
  dateTime: (value: DateInput | null | undefined) => string;
  /** "21:00" opening-hours wall time → "9:00 PM". */
  wallTime: (hhmm: string) => string;
  relative: (value: DateInput | null | undefined, now?: DateInput) => string;
  list: (items: readonly string[]) => string;
  /** 187 → "3:07". */
  clock: (seconds: number) => string;
  duration: (seconds: number | null | undefined) => string;
  /** "UAE time" / "بتوقيت الإمارات", to show next to event times. */
  zoneLabel: string;
}

/** Locale-bound formatters (Asia/Dubai, Latin digits in Arabic). */
export function useFormat(): Formatters {
  const { locale } = useLocale();
  return useMemo(
    () => ({
      locale,
      money: (minor) => formatAed(minor, locale),
      number: (value, opts) => formatNumber(value, locale, opts),
      percent: (fraction, digits) => formatPercent(fraction, locale, digits),
      date: (value, style) => formatDate(value, locale, style),
      time: (value) => formatTime(value, locale),
      dateTime: (value) => formatDateTime(value, locale),
      wallTime: (hhmm) => formatWallTime(hhmm, locale),
      relative: (value, now) => formatRelative(value, locale, now),
      list: (items) => formatList(items, locale),
      clock: (seconds) => formatClock(seconds),
      duration: (seconds) => formatDuration(seconds, locale),
      zoneLabel: translate([common], locale, 'time.uae'),
    }),
    [locale],
  );
}

/** Everything at once, for components that need several pieces. */
export function useI18n() {
  const { locale, dir, setLocale: set } = useLocale();
  const t = useT();
  const f = useFormat();
  return { locale, dir, setLocale: set, t, f };
}

/** `(err) => DescribedError | null` in the current language (null for a cancelled request). */
export function useDescribeError(): (err: unknown) => DescribedError | null {
  const { locale } = useLocale();
  return useCallback((err: unknown) => describeError(err, locale), [locale]);
}

/** `(family, value) => label`, e.g. label('Order', order.status). */
export function useStatusLabel(): (family: StatusEnum, value: string | null | undefined) => string {
  const { locale } = useLocale();
  return useCallback((family: StatusEnum, value: string | null | undefined) => statusLabel(family, value, locale), [locale]);
}

/** Headless language switch: render `<button onClick={toggle} lang={other}>{label}</button>`. */
export function useLanguageSwitch(): { locale: Locale; other: Locale; label: string; ariaLabel: string; toggle: () => void } {
  const { locale } = useLocale();
  const other: Locale = locale === 'ar' ? 'en' : 'ar';
  const toggle = useCallback(() => setLocale(other), [other]);
  const t = translateCommon(locale);
  return { locale, other, label: t('ui.switchLanguage'), ariaLabel: t('ui.switchLanguageLabel'), toggle };
}

const translateCommon = (locale: Locale) => (key: CommonKey, vars?: MessageVars) => translate([common], locale, key, vars);

export interface LocalizedTextProps {
  /** `{ en, ar? }` content from the API (business names, product titles…), or a plain string. */
  value: { en?: string | null; ar?: string | null } | string | null | undefined;
  as?: ElementType;
  className?: string;
  /** On detail screens: show a small "English" tag when the Arabic UI falls back to English. */
  showFallbackTag?: boolean;
  fallbackTagClassName?: string;
}

/** Merchant content in the reader's language, marked with its real `lang` (Arabic fallback to English is visible). */
export function LocalizedText({ value, as: Tag = 'span', className, showFallbackTag, fallbackTagClassName }: LocalizedTextProps) {
  const { locale } = useLocale();
  const picked = pickText(value, locale);
  if (!picked.text) return null;
  return (
    <Tag className={className} lang={picked.lang} dir="auto">
      {picked.text}
      {showFallbackTag && picked.fallback ? (
        <>
          {' '}
          <small className={fallbackTagClassName} lang={locale}>
            {translate([common], locale, 'ui.inEnglish')}
          </small>
        </>
      ) : null}
    </Tag>
  );
}

export type { CommonMessages };
