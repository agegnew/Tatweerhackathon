import { describe, expect, it } from 'vitest';
import { eventIcs, icsEscape, icsUtc } from './ics';

describe('calendar file', () => {
  it('escapes text values', () => {
    expect(icsEscape('Dates, honey; coffee\\tea\nSee you')).toBe('Dates\\, honey\\; coffee\\\\tea\\nSee you');
  });

  it('writes UTC times', () => {
    expect(icsUtc('2026-12-26T12:00:00.000Z')).toBe('20261226T120000Z');
    expect(icsUtc('2026-12-27T10:00:00+04:00')).toBe('20261227T060000Z');
  });

  it('builds one event with CRLF lines no longer than 75 octets', () => {
    const ics = eventIcs(
      {
        id: 'e1',
        title: 'Return to Liwa: winter weekend, with dates, honey and pottery from the family businesses of Liwa',
        description: 'العودة إلى ليوا — عطلة نهاية أسبوع شتوية مع التمور والعسل والفخار من الأنشطة العائلية',
        startsAt: '2027-01-15T12:00:00Z',
        endsAt: '2027-01-17T18:00:00Z',
        place: 'Liwa Oasis',
        url: 'https://example.test/events/e1',
      },
      new Date('2026-12-15T08:00:00Z'),
    );
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('\r\nDTSTART:20270115T120000Z\r\n');
    expect(ics).toContain('\r\nDTEND:20270117T180000Z\r\n');
    expect(ics).toContain('\r\nUID:e1@liwa\r\n');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    // Unfolding gives back the escaped summary.
    expect(ics.replace(/\r\n /g, '')).toContain('SUMMARY:Return to Liwa: winter weekend\\, with dates\\, honey and pottery');
  });
});
