// Display helpers for guide answers. Display only: the original reply text is what goes back to the API.
import type { Formatters, Locale } from '@liwa/i18n';
import { cleanName } from '@/core/format';
import type { GuideT } from './copy';

/** The seeded demo names carry a "Demo " prefix; the shell already says "Demo data" once, so answers drop it. */
export function displayText(text: string): string {
  return text.replace(/\bDemo (?=[A-Z])/g, '');
}

/** Arabic demo names end in "التجريبي/التجريبية" (the same "demo" marker); drop it the same way. */
function cleanArabic(name: string): string {
  return name.replace(/\s+التجريبي(?:ة)?$/u, '').trim();
}

/** The place name in the reader's language, plus the other script for the bilingual second line. */
export function placeNames(name: { en?: string | null; ar?: string | null }, locale: Locale): { primary: string; primaryLang: Locale; secondary: string; secondaryLang: Locale } {
  const en = name.en ? cleanName(name.en) : '';
  const ar = name.ar ? cleanArabic(name.ar) : '';
  if (locale === 'ar' && ar) return { primary: ar, primaryLang: 'ar', secondary: en, secondaryLang: 'en' };
  if (en) return { primary: en, primaryLang: 'en', secondary: ar, secondaryLang: 'ar' };
  return { primary: ar, primaryLang: 'ar', secondary: '', secondaryLang: 'en' };
}

/** "568 m" / "3.0 km" in the reader's language, Latin digits. */
export function distanceText(meters: number, t: GuideT, f: Formatters): string {
  if (meters < 1000) return t('meters', { n: f.number(Math.round(meters)) });
  return t('kilometers', { n: f.number(meters / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
}

export type ParsedHours =
  | { kind: 'openUntil'; time: string; tomorrow: boolean }
  | { kind: 'opens'; day: 'today' | 'tomorrow'; from: string; to: string }
  | { kind: 'closed24' }
  | { kind: 'noHours' };

/**
 * `hoursNext24h` is English by contract ("Open now until 21:00", "Open now until 02:00 tomorrow",
 * "Opens today 09:00–21:00", "Opens tomorrow 16:00–23:30 (next day)", "Closed for the next 24 hours",
 * "No opening hours published"). Read it into parts so both languages can say it with local clock times.
 */
export function parseHours(text: string): ParsedHours | null {
  const until = /^Open now until (\d{1,2}:\d{2})( tomorrow)?$/.exec(text.trim());
  if (until) return { kind: 'openUntil', time: until[1], tomorrow: Boolean(until[2]) };
  const opens = /^Opens (today|tomorrow) (\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/.exec(text.trim());
  if (opens) return { kind: 'opens', day: opens[1] as 'today' | 'tomorrow', from: opens[2], to: opens[3] };
  if (/^Closed for the next 24 hours/.test(text)) return { kind: 'closed24' };
  if (/^No opening hours/.test(text)) return { kind: 'noHours' };
  return null;
}

/** The hours line of a place card, in the reader's language; the server's English line when it cannot be read. */
export function hoursText(card: { openNow: boolean; hoursNext24h: string }, t: GuideT, f: Formatters): { text: string; lang: Locale } {
  const parsed = parseHours(card.hoursNext24h);
  if (parsed) {
    switch (parsed.kind) {
      case 'openUntil':
        return { text: t(parsed.tomorrow ? 'hours.openUntilTomorrow' : 'hours.openUntil', { time: f.wallTime(parsed.time) }), lang: f.locale };
      case 'opens':
        return {
          text: t(parsed.day === 'today' ? 'hours.opensToday' : 'hours.opensTomorrow', { from: f.wallTime(parsed.from), to: f.wallTime(parsed.to) }),
          lang: f.locale,
        };
      case 'closed24':
        return { text: t('hours.closed24'), lang: f.locale };
      case 'noHours':
        return { text: t('hours.noHours'), lang: f.locale };
    }
  }
  if (f.locale === 'en' && card.hoursNext24h) return { text: card.hoursNext24h, lang: 'en' };
  return { text: t(card.openNow ? 'hours.openNow' : 'hours.closed'), lang: f.locale };
}

const CATEGORIES = new Set(['DATES_AND_HONEY', 'CRAFTS_AND_WEAVING', 'COFFEE_ROASTERY', 'HERITAGE_POTTERY_AND_PRINTS', 'HOME_FOOD_AND_SWEETS', 'EXPERIENCES_AND_TOURS']);

/** "Dates and honey"; an unknown code reads as sentence case ("FARM_STAY" → "Farm stay"). */
export function categoryText(code: string, t: GuideT): string {
  if (CATEGORIES.has(code)) return t(`category.${code}` as Parameters<GuideT>[0]);
  const words = code.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Text direction for content in a known language. */
export function dirFor(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}
