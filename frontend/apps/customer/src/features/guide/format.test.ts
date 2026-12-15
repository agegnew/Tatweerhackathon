import { describe, expect, it } from 'vitest';
import { translate } from '@liwa/i18n';
import { formatWallTime, formatNumber, type Locale } from '@liwa/utils';
import { guideCopy, type GuideT } from './copy';
import { categoryText, displayText, distanceText, hoursText, parseHours, placeNames } from './format';
import { centreOf, isPreviewExpired, isWalkingRoute } from './route-plan';

const tFor = (locale: Locale): GuideT => ((key: string, vars?: Record<string, string | number>) => translate([guideCopy], locale, key, vars)) as GuideT;
// Only what the helpers use from the formatters.
const fFor = (locale: Locale) =>
  ({
    locale,
    wallTime: (hhmm: string) => formatWallTime(hhmm, locale),
    number: (v: number, opts?: Intl.NumberFormatOptions) => formatNumber(v, locale, opts),
  }) as unknown as Parameters<typeof hoursText>[2];

describe('guide display helpers', () => {
  it('drops the demo prefix for display only', () => {
    expect(displayText('Demo Palm Pantry and Demo Oasis Roastery. Demo data stays.')).toBe('Palm Pantry and Oasis Roastery. Demo data stays.');
  });

  it('names a place in the reader language, with the other script second', () => {
    const name = { en: 'Demo Palm Pantry', ar: 'مخزن النخلة التجريبي' };
    expect(placeNames(name, 'en')).toMatchObject({ primary: 'Palm Pantry', secondary: 'مخزن النخلة' });
    expect(placeNames(name, 'ar')).toMatchObject({ primary: 'مخزن النخلة', primaryLang: 'ar', secondary: 'Palm Pantry' });
    expect(placeNames({ en: 'Demo Dune Crafts' }, 'ar')).toMatchObject({ primary: 'Dune Crafts', primaryLang: 'en', secondary: '' });
  });

  it('reads the server hours line and says it in both languages', () => {
    expect(parseHours('Open now until 21:00')).toEqual({ kind: 'openUntil', time: '21:00', tomorrow: false });
    expect(parseHours('Open now until 02:00 tomorrow')).toEqual({ kind: 'openUntil', time: '02:00', tomorrow: true });
    expect(parseHours('Opens tomorrow 16:00–23:30 (next day)')).toEqual({ kind: 'opens', day: 'tomorrow', from: '16:00', to: '23:30' });
    expect(parseHours('Something new')).toBeNull();

    const card = { openNow: false, hoursNext24h: 'Opens today 09:00–21:00' };
    expect(hoursText(card, tFor('en'), fFor('en')).text).toBe('Opens today 9:00 AM–9:00 PM');
    const ar = hoursText(card, tFor('ar'), fFor('ar'));
    expect(ar.lang).toBe('ar');
    expect(ar.text).toMatch(/^يفتح اليوم 9:00/);
    expect(ar.text).not.toMatch(/[٠-٩]/);
    expect(hoursText({ openNow: true, hoursNext24h: 'Something new' }, tFor('ar'), fFor('ar')).text).toBe('مفتوح الآن');
  });

  it('formats distances and categories', () => {
    expect(distanceText(568, tFor('en'), fFor('en'))).toBe('568 m');
    expect(distanceText(2977, tFor('en'), fFor('en'))).toBe('3.0 km');
    expect(distanceText(2977, tFor('ar'), fFor('ar'))).toBe('3.0 كم');
    expect(categoryText('DATES_AND_HONEY', tFor('ar'))).toBe('تمور وعسل');
    expect(categoryText('FARM_STAY', tFor('en'))).toBe('Farm stay');
  });
});

describe('route hand-off helpers', () => {
  it('finds the centre of the places', () => {
    expect(
      centreOf([
        { latitude: 23.112, longitude: 53.783 },
        { latitude: 23.116, longitude: 53.789 },
        { latitude: 23.114, longitude: 53.786 },
        { latitude: 23.11, longitude: 53.78 },
      ]),
    ).toEqual({ lat: expect.closeTo(23.113, 6), lng: expect.closeTo(53.7845, 6) });
    expect(centreOf([])).toBeNull();
  });

  it('knows when a preview can no longer be saved', () => {
    const now = Date.parse('2026-12-14T14:00:00Z');
    expect(isPreviewExpired({ expiresAt: '2026-12-14T14:11:08Z' }, now)).toBe(false);
    expect(isPreviewExpired({ expiresAt: '2026-12-14T13:59:59Z' }, now)).toBe(true);
  });

  it('reads the travel mode from the travel-estimate warning', () => {
    const walk = 'TRAVEL_ESTIMATE_STRAIGHT_LINE: Travel times are straight-line estimates assuming an average 4 km/h walking over 1.3× the direct distance.';
    const drive = 'TRAVEL_ESTIMATE_PROVIDER: Travel times are mapbox driving estimates rounded up to whole minutes; they are not guarantees.';
    const hours = 'OPENING_HOURS_CHECKED: Opening hours and temporary-stall dates were checked when this preview was created.';
    expect(isWalkingRoute({ warnings: [walk, hours] })).toBe(true);
    expect(isWalkingRoute({ warnings: [drive, hours] })).toBe(false);
    expect(isWalkingRoute({ warnings: [hours] })).toBe(false);
  });
});
