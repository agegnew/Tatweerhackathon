import { describe, expect, it } from 'vitest';
import { isoToUaeInput, offerPreset, postPresetEnd, roundUpQuarter, uaeInputToIso, uaeInputToMs } from './dates';
import { aedToFils, bpsToPercentText, filsToAedText, parseWhole, percentToBps } from './numbers';
import { newsletterNeedsPoll, offerState, postState, rewardState } from './states';

// Sunday 13 Dec 2026, 10:02 in the UAE (06:02 UTC).
const SUN_1002 = Date.parse('2026-12-13T06:02:00Z');
// Wednesday 16 Dec 2026, 17:50 in the UAE.
const WED_1750 = Date.parse('2026-12-16T13:50:00Z');

describe('UAE dates', () => {
  it('reads datetime-local values as UAE time, whatever the device zone', () => {
    expect(uaeInputToIso('2027-01-10T07:00')).toBe('2027-01-10T07:00:00+04:00');
    expect(uaeInputToMs('2027-01-10T07:00')).toBe(Date.parse('2027-01-10T03:00:00Z'));
    expect(isoToUaeInput('2027-01-20T18:00:00.000Z')).toBe('2027-01-20T22:00');
    expect(uaeInputToMs('2027-02-31T07:00')).toBeNull();
    expect(uaeInputToMs('2027-01-10')).toBeNull();
    expect(uaeInputToIso('')).toBeNull();
  });

  it('rounds up to the next quarter hour', () => {
    expect(isoToUaeInput(roundUpQuarter(SUN_1002))).toBe('2026-12-13T10:15');
    expect(isoToUaeInput(roundUpQuarter(Date.parse('2026-12-13T06:15:00Z')))).toBe('2026-12-13T10:15');
  });

  it('offer quick chips follow the UAE calendar', () => {
    expect(offerPreset('today', SUN_1002)).toEqual({ start: '2026-12-13T10:15', end: '2026-12-13T23:59' });
    expect(offerPreset('days7', SUN_1002)).toEqual({ start: '2026-12-13T10:15', end: '2026-12-20T22:00' });
    // Sunday is still the weekend: from now until tonight.
    expect(offerPreset('weekend', SUN_1002)).toEqual({ start: '2026-12-13T10:15', end: '2026-12-13T23:59' });
    // Wednesday: the coming Saturday and Sunday.
    expect(offerPreset('weekend', WED_1750)).toEqual({ start: '2026-12-19T00:00', end: '2026-12-20T23:59' });
  });

  it('"Until sunset" disappears once 18:00 is close', () => {
    expect(postPresetEnd('sunset', SUN_1002)).toBe('2026-12-13T18:00');
    expect(postPresetEnd('sunset', WED_1750)).toBeNull();
    expect(postPresetEnd('midnight', WED_1750)).toBe('2026-12-16T23:59');
    expect(postPresetEnd('days3', WED_1750)).toBe('2026-12-19T22:00');
  });
});

describe('integer money and percent', () => {
  it('percent → basis points without floats', () => {
    expect(percentToBps('15')).toBe(1500);
    expect(percentToBps('12.5')).toBe(1250);
    expect(percentToBps('0.01')).toBe(1);
    expect(percentToBps('100')).toBe(10_000);
    expect(percentToBps('100.01')).toBeNull();
    expect(percentToBps('0')).toBeNull();
    expect(percentToBps('١٥')).toBe(1500);
    expect(percentToBps('1.234')).toBeNull();
    expect(bpsToPercentText(1250)).toBe('12.5');
    expect(bpsToPercentText(1234)).toBe('12.34');
    expect(bpsToPercentText(1500)).toBe('15');
  });

  it('AED ↔ fils', () => {
    expect(aedToFils('30')).toBe(3000);
    expect(aedToFils('15.5')).toBe(1550);
    expect(aedToFils('0.019')).toBeNull();
    expect(filsToAedText(3000)).toBe('30');
    expect(filsToAedText(1550)).toBe('15.50');
  });

  it('whole numbers in range', () => {
    expect(parseWhole('50', 1, 1_000_000)).toBe(50);
    expect(parseWhole('0', 1, 10)).toBeNull();
    expect(parseWhole('2.5', 1, 10)).toBeNull();
    expect(parseWhole('٣', 1, 10)).toBe(3);
  });
});

describe('display states', () => {
  const now = Date.parse('2026-12-15T10:00:00Z');
  it('offers', () => {
    const base = { startsAt: '2026-12-14T00:00:00Z', endsAt: '2026-12-20T00:00:00Z' };
    expect(offerState({ ...base, status: 'DRAFT' }, now)).toBe('DRAFT');
    expect(offerState({ ...base, status: 'PUBLISHED' }, now)).toBe('LIVE');
    expect(offerState({ ...base, status: 'PUBLISHED', startsAt: '2026-12-16T00:00:00Z' }, now)).toBe('SCHEDULED');
    expect(offerState({ ...base, status: 'PUBLISHED', endsAt: '2026-12-15T09:00:00Z' }, now)).toBe('ENDED');
    expect(offerState({ ...base, status: 'PAUSED' }, now)).toBe('PAUSED');
    expect(offerState({ ...base, status: 'ENDED' }, now)).toBe('ENDED');
  });

  it('posts', () => {
    expect(postState({ status: 'PUBLISHED', startsAt: '2026-12-15T09:00:00Z', endsAt: '2026-12-15T14:00:00Z' }, now)).toBe('LIVE');
    expect(postState({ status: 'PUBLISHED', startsAt: '2026-12-16T09:00:00Z', endsAt: '2026-12-17T14:00:00Z' }, now)).toBe('SCHEDULED');
    expect(postState({ status: 'PUBLISHED', startsAt: '2026-12-14T09:00:00Z', endsAt: '2026-12-15T09:00:00Z' }, now)).toBe('ENDED');
    expect(postState({ status: 'EXPIRED', startsAt: '2026-12-14T09:00:00Z' }, now)).toBe('ENDED');
    expect(postState({ status: 'HIDDEN', startsAt: '2026-12-14T09:00:00Z' }, now)).toBe('HIDDEN');
    expect(postState({ status: 'DRAFT', startsAt: '2026-12-14T09:00:00Z' }, now)).toBe('DRAFT');
  });

  it('rewards past their date read as ended', () => {
    expect(rewardState({ status: 'ACTIVE', validUntil: '2026-12-14T00:00:00Z' }, now)).toBe('ENDED');
    expect(rewardState({ status: 'DRAFT', validUntil: '2026-12-14T00:00:00Z' }, now)).toBe('DRAFT');
    expect(rewardState({ status: 'PAUSED', validUntil: '2027-12-14T00:00:00Z' }, now)).toBe('PAUSED');
  });

  it('newsletter list polls only while something is on its way', () => {
    expect(newsletterNeedsPoll([{ status: 'SENT' }, { status: 'DRAFT' }], now)).toBe(false);
    expect(newsletterNeedsPoll([{ status: 'SENDING' }], now)).toBe(true);
    expect(newsletterNeedsPoll([{ status: 'SCHEDULED', sendAt: '2026-12-15T10:03:00Z' }], now)).toBe(true);
    expect(newsletterNeedsPoll([{ status: 'SCHEDULED', sendAt: '2026-12-16T10:03:00Z' }], now)).toBe(false);
  });
});
