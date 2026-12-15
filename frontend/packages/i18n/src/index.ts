// @liwa/i18n: English/Arabic for the customer, business and admin apps.
//
//   Root layout:  <html lang="en" dir="ltr" suppressHydrationWarning><head><LocaleScript /></head>
//                 <body><LocaleRoot locale={serverLocale?} onLocaleChange={…}>{children}</LocaleRoot></body></html>
//                 (LocaleScript comes from '@liwa/i18n/script' or this barrel; it is a server-safe component.)
//   Feature copy: export const copy = defineMessages({ en: {…}, ar: {…} });   const t = useT(copy);
//   Formatting:   const f = useFormat();  f.money(20000)  f.date(iso, 'weekday')  f.time(iso)
//   Content:      <LocalizedText value={business.name} />   pickText(value, locale)
//   Switch:       setLocale('ar') or useLanguageSwitch()
//   Errors:       useDescribeError()(err) → { title, reference, retryAfterSeconds, fieldErrors }
//   Server read:  parseCookieLocale((await cookies()).get(LOCALE_COOKIE)?.value)  — inside <Suspense> only.
export type { Locale } from '@liwa/utils';
export { dirOf, parseLocale } from '@liwa/utils';
export {
  PLURAL_KEYS,
  choosePlural,
  defineMessages,
  interpolate,
  isPlural,
  lookup,
  pickText,
  translate,
} from './messages';
export type { Dictionary, MessageKey, MessageLeaf, MessageTree, MessageVars, Plural, PluralKey, Translation } from './messages';
export {
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  adoptUserLocale,
  applyDocumentLocale,
  getLocaleSnapshot,
  onLocaleChange,
  parseCookieLocale,
  readSavedLocale,
  setLocale,
  subscribeLocale,
} from './store';
export { common, describeError, statusLabel } from './common';
export type { CommonKey, CommonMessages, DescribedError, StatusEnum } from './common';
export { LOCALE_SCRIPT_SOURCE, LocaleScript } from './script';
export {
  LocaleRoot,
  LocalizedText,
  useDescribeError,
  useFormat,
  useI18n,
  useLanguageSwitch,
  useLocale,
  useStatusLabel,
  useT,
} from './provider';
export type { Formatters, LocaleRootProps, LocalizedTextProps, TFunction } from './provider';
