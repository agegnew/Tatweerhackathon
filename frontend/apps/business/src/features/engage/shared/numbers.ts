// Integer-only parsing for the composers (biz-engage §11.2): AED → fils and percent → basis points without floating
// point, plus whole-number fields. Arabic-Indic digits are accepted (Arabic keyboards), output is always Latin digits.
import { toFils } from '@liwa/utils';

function latinDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, '.')
    .replace(/\s+/g, '');
}

/** "15" → 1500, "12.5" → 1250, "0.01" → 1. Null unless 0 < p ≤ 100 with at most 2 decimals. */
export function percentToBps(input: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(latinDigits(input));
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bps >= 1 && bps <= 10_000 ? bps : null;
}

/** 1500 → "15", 1250 → "12.5", 1234 → "12.34" (for prefilling and for display next to "%"). */
export function bpsToPercentText(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

/** AED typed by a person → fils, or null (negative, 3 decimals, text). "0" → 0. */
export function aedToFils(input: string): number | null {
  return toFils(input);
}

/** 3000 → "30", 1550 → "15.50" (input prefill). */
export function filsToAedText(minor: number): string {
  if (minor % 100 === 0) return String(minor / 100);
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

/** A whole number in [min, max], or null. */
export function parseWhole(input: string, min: number, max: number): number | null {
  const s = latinDigits(input);
  if (!/^\d{1,9}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

/** Unicode isolation for a value placed inside a translated sentence (numbers, money, dates, names). */
export function iso(value: string | number): string {
  return `⁨${value}⁩`;
}
