import { describe, expect, it } from 'vitest';
import { parseCounterCode } from '@liwa/utils';
import { dubaiSlot, occurrenceKey, rememberName, slug } from './keys';
import { classifyCode } from './classify';

const B = '00000000-0000-4000-8000-000000000100';
const R = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde';

describe('experience keys', () => {
  it('slugs names in any script, max 100 chars', () => {
    expect(slug('Pottery Workshop!')).toBe('pottery-workshop');
    expect(slug('  ورشة   الفخار ')).toBe('ورشة-الفخار');
    expect(slug('a'.repeat(150))).toHaveLength(100);
    expect(slug('---')).toBe('');
  });
  it('uses the Dubai day and hour', () => {
    // 21:30 UTC is 01:30 next day in Dubai (UTC+4)
    expect(dubaiSlot(Date.parse('2026-12-14T21:30:00Z'))).toEqual({ date: '2026-12-15', hour: '01' });
    const at = Date.parse('2026-12-15T10:05:00Z');
    expect(occurrenceKey('now', '', at)).toBe('2026-12-15-1400');
    expect(occurrenceKey('morning', '', at)).toBe('2026-12-15-morning');
    expect(occurrenceKey('custom', 'Saturday 4 pm group', at)).toBe('2026-12-15-saturday-4-pm-group');
  });
  it('remembers recent names without duplicates', () => {
    expect(rememberName(['Pottery', 'Tour'], 'tour')).toEqual(['tour', 'Pottery']);
    expect(rememberName(Array.from({ length: 8 }, (_, i) => `n${i}`), 'new')).toHaveLength(8);
  });
});

describe('classifyCode (scanned or typed text → what to do)', () => {
  const perms = { reward: true, visit: true, experience: true };
  it('reads full payloads and legacy forms', () => {
    expect(classifyCode(`LIWA-PROOF:1:VISIT:${TOKEN}`, 'reward', B, perms)).toMatchObject({ ok: true, tab: 'visit', token: TOKEN });
    expect(classifyCode(`LIWA:VP:EXPERIENCE:${TOKEN}`, 'visit', B, perms)).toMatchObject({ ok: true, tab: 'experience' });
    expect(classifyCode(`LIWA-REDEEM:1:${B}:${R}:${TOKEN}`, 'visit', B, perms)).toMatchObject({ ok: true, tab: 'reward', redemptionId: R });
  });
  it('refuses other businesses, unknown text, check-ins and missing permissions', () => {
    const other = '99999999-0000-4000-8000-000000000100';
    expect(classifyCode(`LIWA-REDEEM:1:${other}:${R}:${TOKEN}`, 'reward', B, perms)).toEqual({ ok: false, reason: 'otherBusiness' });
    expect(classifyCode('https://example.com/pay#x', 'reward', B, perms)).toEqual({ ok: false, reason: 'notLiwa' });
    expect(classifyCode(`LIWA-CHECKIN:1:${R}`, 'visit', B, perms)).toEqual({ ok: false, reason: 'checkinOff' });
    expect(classifyCode(`LIWA-PROOF:1:EXPERIENCE:${TOKEN}`, 'visit', B, { ...perms, experience: false })).toEqual({ ok: false, reason: 'noPermission' });
  });
  it('accepts a bare token for the chosen proof type only', () => {
    expect(classifyCode(TOKEN, 'visit', B, perms, 'VISIT')).toMatchObject({ ok: true, tab: 'visit', token: TOKEN });
    expect(classifyCode(TOKEN, 'reward', B, perms)).toEqual({ ok: false, reason: 'wholeReward' });
    expect(parseCounterCode(TOKEN)).toBeNull();
  });
});
