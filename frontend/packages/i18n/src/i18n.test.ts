import { describe, expect, it, vi } from 'vitest';
import { common, describeError, statusLabel } from './common';
import { defineMessages, pickText, translate } from './messages';

const copy = defineMessages({
  en: {
    title: 'Sell',
    greeting: 'Hello {name}',
    items: { one: '{count} item', other: '{count} items' },
    nested: { deep: { leaf: 'Deep' } },
    onlyEnglish: 'Only English',
  },
  ar: {
    title: 'البيع',
    greeting: 'مرحبًا {name}',
    items: { zero: 'لا منتجات', one: 'منتج واحد', two: 'منتجان', few: '{count} منتجات', many: '{count} منتجًا', other: '{count} منتج' },
    nested: { deep: { leaf: 'عميق' } },
    onlyEnglish: '',
  },
});

describe('translate', () => {
  it('picks the language, interpolates and walks nested keys', () => {
    expect(translate([copy], 'en', 'title')).toBe('Sell');
    expect(translate([copy], 'ar', 'title')).toBe('البيع');
    expect(translate([copy], 'en', 'greeting', { name: 'Mariam' })).toBe('Hello Mariam');
    expect(translate([copy], 'ar', 'nested.deep.leaf')).toBe('عميق');
  });

  it('chooses Arabic plural forms for 0, 1, 2, 3, 11 and 100', () => {
    const ar = (count: number) => translate([copy], 'ar', 'items', { count });
    expect(ar(0)).toBe('لا منتجات');
    expect(ar(1)).toBe('منتج واحد');
    expect(ar(2)).toBe('منتجان');
    expect(ar(3)).toBe('3 منتجات');
    expect(ar(11)).toBe('11 منتجًا');
    expect(ar(100)).toBe('100 منتج');
    expect(translate([copy], 'en', 'items', { count: 1 })).toBe('1 item');
    expect(translate([copy], 'en', 'items', { count: 5 })).toBe('5 items');
  });

  it('falls back to English for a missing Arabic string, then to the key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(translate([copy], 'ar', 'onlyEnglish')).toBe('Only English');
    expect(translate([copy], 'en', 'nope.missing')).toBe('nope.missing');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('reaches common keys after the feature dictionary', () => {
    expect(translate([copy, common], 'ar', 'ui.retry')).toBe('حاول مرة أخرى');
    expect(translate([common], 'en', 'time.period.7d')).toBe('Last 7 days');
  });
});

describe('pickText', () => {
  it('uses Arabic when present and marks the English fallback', () => {
    expect(pickText({ en: 'Demo Palm Pantry', ar: 'مخزن النخلة التجريبي' }, 'ar')).toEqual({ text: 'مخزن النخلة التجريبي', lang: 'ar', fallback: false });
    expect(pickText({ en: 'Liwa Passport — demo' }, 'ar')).toEqual({ text: 'Liwa Passport — demo', lang: 'en', fallback: true });
    expect(pickText({ en: 'X', ar: 'س' }, 'en')).toEqual({ text: 'X', lang: 'en', fallback: false });
    expect(pickText(null, 'en').text).toBe('');
  });
});

describe('describeError', () => {
  it('translates by code and keeps the reference', () => {
    const d = describeError({ name: 'ApiError', status: 412, code: 'VERSION_CONFLICT', message: 'stale', requestId: '6bcb1e4b-aaaa', details: [] }, 'ar');
    expect(d?.title).toBe(common.ar.errors.VERSION_CONFLICT);
    expect(d?.reference).toBe('6bcb1e4b');
    expect(d?.detail).toBe('stale');
  });

  it('counts down rate limits, falls back by status, and ignores aborts', () => {
    expect(describeError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 27 }, 'en')?.title).toBe('Too many attempts. Try again in 27 s.');
    expect(describeError({ status: 429, code: 'RATE_LIMITED' }, 'en')?.title).toBe('Too many attempts. Try again in a moment.');
    expect(describeError({ status: 422, code: 'SOMETHING_NEW' }, 'en')?.title).toBe("This can't be done right now.");
    expect(describeError({ status: 502, code: 'HTTP_502' }, 'en')?.title).toBe('Something went wrong on our side. Try again.');
    expect(describeError(new TypeError('Failed to fetch'), 'en')?.title).toBe(common.en.errors.NETWORK_ERROR);
    expect(describeError(new DOMException('aborted', 'AbortError'), 'en')).toBeNull();
  });

  it('maps validation details to fields', () => {
    const d = describeError(
      { status: 400, code: 'VALIDATION_ERROR', details: [{ field: 'identifier', code: 'too_small', message: 'Too small' }] },
      'en',
    );
    expect(d?.fieldErrors).toEqual({ identifier: 'Too small' });
  });
});

describe('statusLabel', () => {
  it('labels enums and humanizes unknown values', () => {
    expect(statusLabel('Order', 'READY', 'en')).toBe('Ready');
    expect(statusLabel('Order', 'READY', 'ar')).toBe('جاهز');
    expect(statusLabel('StampStatus', 'REVERSED', 'en')).toBe('Reversed');
    expect(statusLabel('Order', 'SOMETHING_ELSE', 'en')).toBe('Something else');
  });
});

// Compile-time: a missing Arabic key is an error.
defineMessages({
  en: { a: 'A', b: 'B' },
  // @ts-expect-error `b` is missing in Arabic
  ar: { a: 'أ' },
});

describe('Arabic sentences with English values', () => {
  const dict = defineMessages({ en: { pickup: 'Pickup at {branch}', count: '{count} left' }, ar: { pickup: 'الاستلام من {branch}', count: 'متبقٍ {count}' } });

  it('isolates a value with Latin letters so it keeps its own direction', () => {
    expect(translate([dict], 'ar', 'pickup', { branch: 'Festival stall' })).toBe('الاستلام من \u2068Festival stall\u2069');
  });

  it('leaves numbers, Arabic values and English sentences alone', () => {
    expect(translate([dict], 'ar', 'count', { count: 3 })).toBe('متبقٍ 3');
    expect(translate([dict], 'ar', 'pickup', { branch: 'ركن المهرجان' })).toBe('الاستلام من ركن المهرجان');
    expect(translate([dict], 'en', 'pickup', { branch: 'Festival stall' })).toBe('Pickup at Festival stall');
  });
});
