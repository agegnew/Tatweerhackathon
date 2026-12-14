import { BranchSchedule } from '../discovery/opening-hours';
import { describeNext24h } from './guide-catalog.service';
import { roughDistance, roughMinutes } from './guide-tools';

const schedule = (over: Partial<BranchSchedule> = {}): BranchSchedule => ({
  branchId: 'b',
  timezone: 'Asia/Dubai',
  status: 'ACTIVE',
  kind: 'PERMANENT',
  validFrom: null,
  validUntil: null,
  hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '09:00', closesLocal: '21:00', closesNextDay: false })),
  exceptions: [],
  ...over,
} as BranchSchedule);

/** UTC instant of a Dubai wall-clock time. */
const dubai = (iso: string) => new Date(`${iso}+04:00`);

describe('Liwa Guide text helpers', () => {
  it('coarsens distances and travel times before they reach the model', () => {
    expect([roughDistance(189), roughDistance(999), roughDistance(1499), roughDistance(1500), roughDistance(9400)]).toEqual([
      'under 1 km',
      'under 1 km',
      'about 1 km',
      'about 2 km',
      'about 9 km',
    ]);
    expect(roughDistance(23_000)).toBe('about 25 km');
    expect([roughMinutes(0), roughMinutes(60), roughMinutes(400), roughMinutes(1000)]).toEqual([0, 5, 5, 15]);
  });

  it('says whether the next opening is today or tomorrow, in the branch time zone', () => {
    expect(describeNext24h(schedule(), dubai('2026-12-14T14:30:00'), 'Asia/Dubai')).toBe('Open now until 21:00');
    expect(describeNext24h(schedule(), dubai('2026-12-14T07:30:00'), 'Asia/Dubai')).toBe('Opens today 09:00–21:00');
    expect(describeNext24h(schedule(), dubai('2026-12-14T22:00:00'), 'Asia/Dubai')).toBe('Opens tomorrow 09:00–21:00');
    expect(describeNext24h(schedule({ hours: [] }), dubai('2026-12-14T22:00:00'), 'Asia/Dubai')).toBe('Closed for the next 24 hours');
    const night = schedule({ hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '18:00', closesLocal: '02:00', closesNextDay: true })) });
    expect(describeNext24h(night, dubai('2026-12-14T23:00:00'), 'Asia/Dubai')).toBe('Open now until 02:00 tomorrow');
    expect(describeNext24h(night, dubai('2026-12-14T12:00:00'), 'Asia/Dubai')).toBe('Opens today 18:00–02:00 (next day)');
  });
});
