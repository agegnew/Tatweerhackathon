// Dictionary types and the pure translate step. A dictionary is `{ en, ar }` where `en` is the source tree and `ar`
// must have exactly the same keys (a missing Arabic key is a compile error). Leaves are complete phrases with
// `{name}` placeholders, or a Plural object chosen by `count`. Never build sentences from fragments.
import type { Locale } from '@liwa/utils';

export const PLURAL_KEYS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
export type PluralKey = (typeof PLURAL_KEYS)[number];

/** Plural leaf, chosen with Intl.PluralRules(locale) using `vars.count`. Arabic uses zero/one/two/few/many/other. */
export type Plural = { other: string } & Partial<Record<Exclude<PluralKey, 'other'>, string>>;

export type MessageLeaf = string | Plural;
export interface MessageTree {
  [key: string]: MessageLeaf | MessageTree;
}

type IsPlural<T> = T extends { other: string } ? ([Exclude<keyof T, PluralKey>] extends [never] ? true : false) : false;
type IsLeaf<T> = T extends string ? true : IsPlural<T>;

/** Dotted key paths of a tree: 'title', 'errors.RATE_LIMITED', 'status.Order.CONFIRMED'. */
export type MessageKey<T> = {
  [K in keyof T & string]: IsLeaf<T[K]> extends true ? K : `${K}.${MessageKey<T[K]>}`;
}[keyof T & string];

/** The Arabic side: same keys, any string; plural leaves may use any categories. */
export type Translation<T> = {
  [K in keyof T]: T[K] extends string ? string : IsPlural<T[K]> extends true ? Plural : Translation<T[K]>;
};

export interface Dictionary<E extends MessageTree = MessageTree> {
  en: E;
  ar: Translation<E>;
}

/** Placeholder values. Numbers are written with Latin digits in both languages. */
export type MessageVars = Record<string, string | number | null | undefined>;

/** Declare a feature dictionary: `export const copy = defineMessages({ en: {…}, ar: {…} })`. */
export function defineMessages<E extends MessageTree>(dict: { en: E; ar: Translation<E> }): Dictionary<E> {
  return dict as Dictionary<E>;
}

export function isPlural(v: unknown): v is Plural {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { other?: unknown }).other === 'string' &&
    Object.keys(v).every((k) => (PLURAL_KEYS as readonly string[]).includes(k))
  );
}

export function lookup(tree: unknown, key: string): MessageLeaf | undefined {
  let node: unknown = tree;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' || isPlural(node) ? node : undefined;
}

const pluralRules = new Map<Locale, Intl.PluralRules>();
function pluralCategory(locale: Locale, count: number): Intl.LDMLPluralRule {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale === 'ar' ? 'ar' : 'en');
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

/** Pick the plural form: an explicit `zero` wins for 0 in any language, then the CLDR category, then `other`. */
export function choosePlural(leaf: Plural, locale: Locale, count: number): string {
  if (count === 0 && leaf.zero !== undefined) return leaf.zero;
  return leaf[pluralCategory(locale, count)] ?? leaf.other;
}

/** Replace `{name}` placeholders; unknown placeholders are left visible so a missing value is noticed in review. */
export function interpolate(template: string, vars?: MessageVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const v = vars[name];
    return v === undefined || v === null ? match : String(v);
  });
}

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (process.env.NODE_ENV === 'production') return;
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(`[i18n] ${message}`);
}

// Module-local: this package has no Node types; Next inlines process.env.NODE_ENV at build time.
declare const process: { env: Record<string, string | undefined> };

/**
 * Translate one key. Search order: the feature dictionaries in order, Arabic first when the locale is Arabic, then
 * English (a missing Arabic string falls back to English, with a dev warning), then the key itself.
 */
/** First-strong isolate … pop directional isolate: the value keeps its own direction inside the sentence. */
const FSI = '\u2068';
const PDI = '\u2069';

/**
 * In an Arabic sentence, a value with Latin letters (a shop, branch or offer name entered in English) is isolated, so
 * it cannot pull its neighbours into its own direction: "الاستلام من Festival stall" stays in order, and
 * "10% off everything" keeps its number on the left. Numbers and Arabic values are left as they are.
 */
function isolateLatin(vars: MessageVars | undefined): MessageVars | undefined {
  if (!vars) return vars;
  let out: Record<string, unknown> | undefined;
  for (const [k, v] of Object.entries(vars)) {
    if (typeof v === 'string' && /[A-Za-z]/.test(v) && !v.startsWith(FSI)) (out ??= { ...vars })[k] = `${FSI}${v}${PDI}`;
  }
  return (out as MessageVars | undefined) ?? vars;
}

export function translate(dicts: ReadonlyArray<{ en: unknown; ar: unknown }>, locale: Locale, key: string, vars?: MessageVars): string {
  let leaf: MessageLeaf | undefined;
  if (locale === 'ar') {
    for (const d of dicts) if ((leaf = lookup(d.ar, key))) break;
    if (!leaf) warnOnce(`Missing Arabic text for "${key}"; showing English.`);
    else vars = isolateLatin(vars);
  }
  if (!leaf) for (const d of dicts) if ((leaf = lookup(d.en, key))) break;
  if (!leaf) {
    warnOnce(`Missing text for "${key}".`);
    return key;
  }
  const count = typeof vars?.count === 'number' ? vars.count : undefined;
  const text = typeof leaf === 'string' ? leaf : choosePlural(leaf, locale, count ?? 0);
  return interpolate(text, vars);
}

/** Merchant/API content `{ en, ar? }`: the text for the locale, or English with `fallback: true`. */
export function pickText(
  value: { en?: string | null; ar?: string | null } | string | null | undefined,
  locale: Locale,
): { text: string; lang: Locale; fallback: boolean } {
  if (!value) return { text: '', lang: locale, fallback: false };
  if (typeof value === 'string') return { text: value, lang: 'en', fallback: locale === 'ar' };
  const ar = value.ar?.trim();
  const en = value.en?.trim();
  if (locale === 'ar' && ar) return { text: ar, lang: 'ar', fallback: false };
  if (en) return { text: en, lang: 'en', fallback: locale === 'ar' };
  if (ar) return { text: ar, lang: 'ar', fallback: locale === 'en' };
  return { text: '', lang: locale, fallback: false };
}
