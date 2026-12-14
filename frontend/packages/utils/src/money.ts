// Money is integer fils (minor units) end to end. These helpers only display or parse; they never decide a price.
import { LOCALE_TAGS, type Locale } from './locale';

const cache = new Map<string, Intl.NumberFormat>();
function nf(tag: string, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${tag}|${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.NumberFormat(tag, opts);
    cache.set(key, f);
  }
  return f;
}

/** 20000 → "AED 200.00" (en) / "‏200.00 د.إ.‏" (ar). Wrap the result in <bdi> when it sits inside other text. */
export function formatAed(minor: number, locale: Locale = 'en', opts: { currency?: string } = {}): string {
  return nf(LOCALE_TAGS[locale].money, {
    style: 'currency',
    currency: opts.currency ?? 'AED',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** Alias of formatAed for currency-neutral call sites. */
export const formatMoney = formatAed;

/** 20000 → "200.00" (no currency), for inputs and tight table cells. */
export function formatMinorPlain(minor: number, locale: Locale = 'en'): string {
  return nf(LOCALE_TAGS[locale].number, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).format(minor / 100);
}

/** Plain number with grouping: 1234 → "1,234". */
export function formatNumber(value: number, locale: Locale = 'en', opts: Intl.NumberFormatOptions = {}): string {
  return nf(LOCALE_TAGS[locale].number, opts).format(value);
}

/** 0.4567 → "46%" (maximumFractionDigits 0 by default). */
export function formatPercent(fraction: number, locale: Locale = 'en', maximumFractionDigits = 0): string {
  return nf(LOCALE_TAGS[locale].number, { style: 'percent', maximumFractionDigits }).format(fraction);
}

/**
 * Parse what a person typed into fils without floating point: "15.5" → 1550, "15" → 1500, "0.05" → 5.
 * Accepts Arabic-Indic digits and the Arabic decimal separator. Returns null for anything else (negative, 3 decimals, text).
 */
export function toFils(input: string | number): number | null {
  const raw = typeof input === 'number' ? String(input) : input;
  const s = raw
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, '.')
    .replace(/\s+/g, '');
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = Number((m[2] ?? '').padEnd(2, '0'));
  const total = whole * 100 + frac;
  return Number.isSafeInteger(total) ? total : null;
}

/** 1550 → "15.50", for prefilling an amount input. */
export function filsToInput(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** value / denominator, or null when the denominator is 0 or missing (show "—", never NaN). */
export function ratio(value: number, denominator: number | null | undefined): number | null {
  return denominator ? value / denominator : null;
}

/** Basis points (0..10000) → fraction (0..1). */
export function bpToFraction(bp: number | null | undefined): number | null {
  return bp === null || bp === undefined ? null : bp / 10_000;
}
