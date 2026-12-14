import { describe, expect, it } from 'vitest';
import { appUrl, safeNextPath } from './app-url';
import { encodeCounterCode, parseCounterCode } from './counter-code';
import { formatDate, formatDateTime, formatList, formatRelative, formatTime } from './datetime';
import { filsToInput, formatAed, ratio, toFils } from './money';
import { localDateOf, localPeriod, regionWindow, validateRange, windowQuery } from './period';

const B = '00000000-0000-4000-8000-000000000100';
const R = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const TOKEN = 'p_YL2O66y78TGTBalk4Rkuoo4u218bedSjnYIfinnYY';

describe('counter codes', () => {
  it('round-trips every kind', () => {
    for (const code of [
      { kind: 'PROOF', purpose: 'VISIT', token: TOKEN },
      { kind: 'PROOF', purpose: 'EXPERIENCE', token: TOKEN },
      { kind: 'REDEEM', businessId: B, redemptionId: R, token: TOKEN },
      { kind: 'CHECKIN', checkinId: R },
    ] as const) {
      expect(parseCounterCode(encodeCounterCode(code))).toEqual(code);
    }
    expect(encodeCounterCode({ kind: 'PROOF', purpose: 'VISIT', token: TOKEN })).toBe(`LIWA-PROOF:1:VISIT:${TOKEN}`);
    expect(encodeCounterCode({ kind: 'REDEEM', businessId: B, redemptionId: R, token: TOKEN })).toBe(`LIWA-REDEEM:1:${B}:${R}:${TOKEN}`);
  });

  it("accepts biz-sell's legacy forms and surrounding whitespace", () => {
    expect(parseCounterCode(`  LIWA:VP:VISIT:${TOKEN}\n`)).toEqual({ kind: 'PROOF', purpose: 'VISIT', token: TOKEN });
    expect(parseCounterCode(`LIWA:VP:EXPERIENCE:${TOKEN}`)).toEqual({ kind: 'PROOF', purpose: 'EXPERIENCE', token: TOKEN });
    expect(parseCounterCode(`LIWA:RR:${B}:${R}:${TOKEN}`)).toEqual({ kind: 'REDEEM', businessId: B, redemptionId: R, token: TOKEN });
  });

  it('rejects anything else', () => {
    for (const bad of [
      '',
      null,
      'hello',
      `https://tatweer.42studio.fit/pay#${TOKEN}`,
      `LIWA-PROOF:2:VISIT:${TOKEN}`,
      `LIWA-PROOF:1:SHOP:${TOKEN}`,
      `LIWA-PROOF:1:VISIT:${TOKEN}:extra`,
      `LIWA-REDEEM:1:not-a-uuid:${R}:${TOKEN}`,
      `LIWA-REDEEM:1:${B}:${R}:bad token`,
      'LIWA-CHECKIN:1:123',
    ]) {
      expect(parseCounterCode(bad as string)).toBeNull();
    }
    expect(() => encodeCounterCode({ kind: 'REDEEM', businessId: 'x', redemptionId: R, token: TOKEN })).toThrow();
  });
});

describe('money', () => {
  it('formats 20000 fils as AED 200.00 in both languages with Latin digits', () => {
    expect(formatAed(20000, 'en').replace(/\s/g, ' ')).toBe('AED 200.00');
    const ar = formatAed(20000, 'ar');
    expect(ar).toContain('200.00');
    expect(ar).toContain('د.إ.');
    expect(ar).not.toMatch(/[٠-٩]/);
  });

  it('parses typed amounts into fils without floats', () => {
    expect(toFils('15.5')).toBe(1550);
    expect(toFils('15.50')).toBe(1550);
    expect(toFils('15')).toBe(1500);
    expect(toFils('0.05')).toBe(5);
    expect(toFils('١٥٫٥')).toBe(1550);
    expect(toFils(' 7,25 ')).toBe(725);
    expect(toFils('-1')).toBeNull();
    expect(toFils('1.234')).toBeNull();
    expect(toFils('abc')).toBeNull();
    expect(filsToInput(1550)).toBe('15.50');
    expect(filsToInput(5)).toBe('0.05');
    expect(ratio(3, 0)).toBeNull();
    expect(ratio(3, 4)).toBe(0.75);
  });
});

describe('dates in Asia/Dubai', () => {
  it('crosses UAE midnight correctly (FE-003 boundary)', () => {
    // 20:30Z on 25 Dec is 00:30 on 26 Dec in the UAE.
    expect(formatDate('2026-12-25T20:30:00Z', 'en', 'medium')).toBe('26 Dec 2026');
    expect(formatTime('2026-12-25T20:30:00Z', 'en')).toBe('12:30 AM');
    expect(formatDateTime('2026-12-25T20:30:00Z', 'en')).toBe('26 Dec 2026, 12:30 AM');
    expect(formatDate('2026-12-25T20:30:00Z', 'en', 'weekday')).toBe('Saturday 26 December');
    expect(formatDate('2026-12-25T20:30:00Z', 'ar', 'medium')).not.toMatch(/[٠-٩]/);
    expect(localDateOf('2026-12-25T19:59:59Z')).toBe('2026-12-25');
    expect(localDateOf('2026-12-25T20:00:00Z')).toBe('2026-12-26');
  });

  it('formats relative times and lists', () => {
    expect(formatRelative('2026-12-13T10:00:00Z', 'en', '2026-12-14T10:00:00Z')).toBe('yesterday');
    expect(formatRelative('2026-12-14T10:04:00Z', 'en', '2026-12-14T10:00:00Z')).toBe('in 4 minutes');
    expect(formatList(['dates', 'honey', 'coffee'], 'en')).toBe('dates, honey and coffee');
    expect(formatDate(undefined)).toBe('');
  });
});

describe('periods', () => {
  it('builds [from, to) windows at local midnight with +04:00', () => {
    expect(regionWindow('2026-12-08', '2026-12-14')).toEqual({ from: '2026-12-08T00:00:00+04:00', to: '2026-12-15T00:00:00+04:00' });
    const now = '2026-12-14T21:30:00Z'; // already 15 Dec in the UAE
    expect(localPeriod('today', 'Asia/Dubai', now)).toMatchObject({ fromDate: '2026-12-15', toDate: '2026-12-15', from: '2026-12-15T00:00:00+04:00', to: '2026-12-16T00:00:00+04:00' });
    expect(localPeriod('7d', 'Asia/Dubai', now)).toMatchObject({ fromDate: '2026-12-09', toDate: '2026-12-15' });
    expect(localPeriod('30d', 'Asia/Dubai', now).fromDate).toBe('2026-11-16');
    expect(localPeriod('month', 'Asia/Dubai', now)).toMatchObject({ fromDate: '2026-12-01', toDate: '2026-12-31', to: '2027-01-01T00:00:00+04:00' });
    expect(localPeriod('lastMonth', 'Asia/Dubai', now)).toMatchObject({ fromDate: '2026-11-01', toDate: '2026-11-30' });
    expect(localPeriod('festival', 'Asia/Dubai', now)).toMatchObject({ fromDate: '2026-12-01', toDate: '2026-12-15' });
  });

  it('validates custom ranges (max 366 days)', () => {
    expect(validateRange('2026-12-01', '2026-12-14')).toBeNull();
    expect(validateRange('2026-12-14', '2026-12-01')).toBe('END_BEFORE_START');
    expect(validateRange('2025-01-01', '2026-12-31')).toBe('TOO_LONG');
    expect(validateRange('2026-02-30', '2026-03-01')).toBe('INVALID_DATE');
  });

  it('encodes the offset safely in a query string', () => {
    const qs = new URLSearchParams(windowQuery(regionWindow('2026-12-14', '2026-12-14'))).toString();
    expect(qs).toBe('from=2026-12-14T00%3A00%3A00%2B04%3A00&to=2026-12-15T00%3A00%3A00%2B04%3A00');
  });
});

describe('cross-app links', () => {
  it('adds the target basePath once', () => {
    expect(appUrl('customer', `/businesses/${B}`)).toBe(`/businesses/${B}`);
    expect(appUrl('business', `/${B}/sell`)).toBe(`/business/${B}/sell`);
    expect(appUrl('business', '/business/x')).toBe('/business/x');
    expect(appUrl('admin')).toBe('/admin');
    expect(appUrl('customer')).toBe('/');
  });

  it('only allows same-app relative next paths', () => {
    expect(safeNextPath('/x/y?z=1')).toBe('/x/y?z=1');
    expect(safeNextPath('//evil.example')).toBe('/');
    expect(safeNextPath('https://evil.example', '/home')).toBe('/home');
    expect(safeNextPath('/\\evil')).toBe('/');
  });

  it('rejects control characters and backslashes the URL parser would strip or rewrite', () => {
    expect(safeNextPath('/\t/evil.example')).toBe('/');
    // `?next=/%09/evil.example` as URLSearchParams decodes it
    expect(safeNextPath(new URLSearchParams('next=/%09/evil.example').get('next'))).toBe('/');
    expect(safeNextPath('/\n/evil.example')).toBe('/');
    expect(safeNextPath('/\r\n/evil.example')).toBe('/');
    expect(safeNextPath('/\u0000/evil.example')).toBe('/');
    expect(safeNextPath('/\u007F/evil.example')).toBe('/');
    expect(safeNextPath('\\\\evil.example')).toBe('/');
    expect(safeNextPath('/x\\y')).toBe('/');
    expect(safeNextPath('/%2F/evil.example')).toBe('/%2F/evil.example');
    expect(safeNextPath('javascript:alert(1)')).toBe('/');
    expect(safeNextPath('', '/home')).toBe('/home');
    expect(safeNextPath(null)).toBe('/');
  });

  it('keeps the query and fragment of a safe path', () => {
    expect(safeNextPath('/pay#tok_123')).toBe('/pay#tok_123');
    expect(safeNextPath('/business/x/orders?status=READY#top')).toBe('/business/x/orders?status=READY#top');
    expect(safeNextPath('/a/../b')).toBe('/b');
  });
});
