// The chosen language, shared by the three apps on one origin: a first-party cookie `liwa_locale` (Path=/, 1 year,
// readable by JS and by server components), mirrored in localStorage. No locale segment in URLs.
import { dirOf, parseLocale, type Locale } from '@liwa/utils';

export const LOCALE_COOKIE = 'liwa_locale';
export const LOCALE_STORAGE_KEY = 'liwa.locale';
const ONE_YEAR = 60 * 60 * 24 * 365;

let current: Locale | null = null;
const listeners = new Set<() => void>();
const changeHandlers = new Set<(locale: Locale) => void>();

/** The saved choice, or null when the person never chose (cookie first, then localStorage). Browser only. */
export function readSavedLocale(): Locale | null {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(/(?:^|;\s*)liwa_locale=(en|ar)(?:;|$)/);
  if (m) return m[1] as Locale;
  try {
    const v = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (v === 'en' || v === 'ar') return v;
  } catch {
    // Storage blocked (private mode): the cookie is enough.
  }
  return null;
}

/** Locale from a cookie value read on the server: `parseCookieLocale((await cookies()).get(LOCALE_COOKIE)?.value)`. */
export function parseCookieLocale(value: string | null | undefined): Locale {
  return parseLocale(value);
}

export function getLocaleSnapshot(): Locale {
  if (current === null) current = readSavedLocale() ?? 'en';
  return current;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    // Another tab (or another app on this origin) switched language.
    if (e.key !== LOCALE_STORAGE_KEY || (e.newValue !== 'en' && e.newValue !== 'ar') || e.newValue === current) return;
    current = e.newValue;
    applyDocumentLocale(current);
    listeners.forEach((l) => l());
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** Set `<html lang dir>`. */
export function applyDocumentLocale(locale: Locale): void {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  if (html.lang !== locale) html.lang = locale;
  const dir = dirOf(locale);
  if (html.dir !== dir) html.dir = dir;
}

/**
 * Switch language everywhere on this origin: cookie + localStorage, `<html lang dir>`, every mounted useT() re-renders,
 * and registered handlers run (apps send `PATCH /v1/me { locale }` there when signed in; failures can be ignored).
 */
export function setLocale(locale: Locale): void {
  const next = parseLocale(locale);
  if (typeof document !== 'undefined') {
    const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=${ONE_YEAR}; SameSite=Lax${secure}`;
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Storage blocked: the cookie is enough.
    }
  }
  const changed = next !== current;
  current = next;
  applyDocumentLocale(next);
  if (changed) {
    listeners.forEach((l) => l());
    changeHandlers.forEach((h) => {
      try {
        h(next);
      } catch {
        // A failing handler must not block the switch.
      }
    });
  }
}

/** Run `handler` after every language switch (returns an unsubscribe function). */
export function onLocaleChange(handler: (locale: Locale) => void): () => void {
  changeHandlers.add(handler);
  return () => changeHandlers.delete(handler);
}

/**
 * Adopt the signed-in user's saved language (`me.locale`) only when this browser has no choice yet, so a person who
 * picked Arabic on another device sees Arabic here, while a choice made on this device always wins.
 */
export function adoptUserLocale(locale: string | null | undefined): void {
  if (locale && readSavedLocale() === null && parseLocale(locale) !== getLocaleSnapshot()) setLocale(parseLocale(locale));
}
