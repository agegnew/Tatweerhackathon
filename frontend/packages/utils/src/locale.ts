// Locale tags shared by every formatter. Deterministic across Node ICU and browser ICU (no hydration mismatch):
// Arabic keeps Latin digits (ar-AE-u-nu-latn), English money uses en-AE ("AED 200.00"), English dates use en-GB.
// Every visitor-facing time is in the region's zone (Asia/Dubai, UTC+4 all year, no daylight saving).

export type Locale = 'en' | 'ar';

export const DEFAULT_TIME_ZONE = 'Asia/Dubai';

export const LOCALE_TAGS = {
  en: { number: 'en-AE', money: 'en-AE', date: 'en-GB' },
  ar: { number: 'ar-AE-u-nu-latn', money: 'ar-AE-u-nu-latn', date: 'ar-AE-u-nu-latn' },
} as const satisfies Record<Locale, { number: string; money: string; date: string }>;

/** 'ar' only for an exact 'ar' (or 'ar-…'); everything else is English. */
export function parseLocale(value: string | null | undefined): Locale {
  return typeof value === 'string' && /^ar(-|$)/i.test(value.trim()) ? 'ar' : 'en';
}

export function dirOf(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}
