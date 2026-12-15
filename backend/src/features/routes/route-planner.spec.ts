import { StraightLineMapProvider } from '../../core/maps/straight-line.map-provider';
import type { RouteCandidate } from '../discovery/discovery.service';
import { BranchSchedule, HoursInterval } from '../discovery/opening-hours';
import { planRoute, PlannerInput, retime } from './route-planner';

const estimator = new StraightLineMapProvider();
const START = { latitude: 23.11, longitude: 53.78 };
const dubai = (hhmm: string, date = '2026-12-07') => new Date(`${date}T${hhmm}:00+04:00`);

function everyDay(opensLocal: string, closesLocal: string): HoursInterval[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal, closesLocal, closesNextDay: false }));
}

let seq = 0;
function candidate(over: Partial<RouteCandidate> & { lat?: number; lng?: number } = {}): RouteCandidate {
  seq += 1;
  const id = `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
  return {
    branchId: id,
    businessId: `b-${id}`,
    businessName: `Synthetic stall ${seq}`,
    businessCategory: 'FOOD',
    branchName: 'Stall',
    location: { latitude: over.lat ?? 23.112, longitude: over.lng ?? 53.783 },
    distanceMeters: 0,
    challengeIds: [],
    products: [{ category: 'DATES', nameEn: 'Khalas dates', nameAr: null, minPriceMinor: 2000 }],
    ...over,
  };
}

function schedules(cands: RouteCandidate[], hours: Record<string, HoursInterval[]> = {}): Map<string, BranchSchedule> {
  return new Map(
    cands.map((c) => [
      c.branchId,
      {
        branchId: c.branchId,
        timezone: 'Asia/Dubai',
        status: 'ACTIVE',
        kind: 'PERMANENT',
        validFrom: null,
        validUntil: null,
        hours: hours[c.branchId] ?? everyDay('09:00', '21:00'),
        exceptions: [],
      },
    ]),
  );
}

function input(cands: RouteCandidate[], over: Partial<PlannerInput> = {}): PlannerInput {
  return {
    start: START,
    startsAt: dubai('10:00'),
    endsAt: dubai('13:00'),
    interests: [],
    budgetMinor: undefined,
    maxStops: 5,
    requestedChallengeIds: [],
    candidates: cands,
    schedules: schedules(cands),
    leg: (a, b) => estimator.leg(a, b, 'DRIVING'),
    ...over,
  };
}

describe('planRoute', () => {
  it('is deterministic and keeps every stop inside opening hours and the available time', () => {
    const cands = [candidate(), candidate({ lat: 23.116, lng: 53.789 }), candidate({ lat: 23.143, lng: 53.788 })];
    const a = planRoute(input(cands));
    const b = planRoute(input([...cands].reverse()));
    expect(a.stops.map((s) => s.candidate.branchId)).toEqual(b.stops.map((s) => s.candidate.branchId));
    expect(a.stops).toHaveLength(3);
    let clock = dubai('10:00');
    for (const s of a.stops) {
      expect(s.arrivalAt.getTime()).toBeGreaterThanOrEqual(clock.getTime() + s.travelSeconds * 1000);
      expect(s.departureAt.getTime() - s.arrivalAt.getTime()).toBe(20 * 60_000);
      expect(s.departureAt <= dubai('13:00')).toBe(true);
      clock = s.departureAt;
    }
  });

  it('excludes a stop that closes before a full visit and one that never opens in the window', () => {
    const closingSoon = candidate();
    const closed = candidate({ lat: 23.116, lng: 53.789 });
    const open = candidate({ lat: 23.143, lng: 53.788 });
    const cands = [closingSoon, closed, open];
    const result = planRoute(
      input(cands, {
        schedules: schedules(cands, {
          [closingSoon.branchId]: everyDay('08:00', '10:10'), // a 20-minute visit cannot finish
          [closed.branchId]: everyDay('16:00', '22:00'),
        }),
      }),
    );
    expect(result.stops.map((s) => s.candidate.branchId)).toEqual([open.branchId]);
    expect(result.excluded.closedDuringWindow).toBe(1);
  });

  it('waits briefly for an opening but never longer than 30 minutes', () => {
    const soon = candidate();
    const late = candidate({ lat: 23.116, lng: 53.789 });
    const cands = [soon, late];
    const result = planRoute(
      input(cands, {
        maxStops: 1,
        schedules: schedules(cands, { [soon.branchId]: everyDay('10:20', '18:00'), [late.branchId]: everyDay('11:30', '18:00') }),
      }),
    );
    expect(result.stops).toHaveLength(1);
    expect(result.stops[0].candidate.branchId).toBe(soon.branchId);
    expect(result.stops[0].arrivalAt).toEqual(dubai('10:20'));
  });

  it('filters by interests (category or name) and returns an explained empty result when nothing matches', () => {
    const dates = candidate();
    const crafts = candidate({ businessCategory: 'HANDICRAFTS', products: [{ category: 'WEAVING', nameEn: 'Palm basket', nameAr: null, minPriceMinor: 9000 }] });
    const result = planRoute(input([dates, crafts], { interests: ['weaving'] }));
    expect(result.stops.map((s) => s.candidate.branchId)).toEqual([crafts.branchId]);
    expect(result.stops[0].matchedInterests).toEqual(['weaving']);
    const none = planRoute(input([dates, crafts], { interests: ['camel racing'] }));
    expect(none.stops).toEqual([]);
    expect(none.excluded.notMatchingInterests).toBe(2);
  });

  it('distinguishes zero budget (no spend) from an unspecified budget and caps spend to a positive budget', () => {
    const cheap = candidate({ products: [{ category: 'DATES', nameEn: 'Dates', nameAr: null, minPriceMinor: 2000 }] });
    const pricey = candidate({ lat: 23.116, lng: 53.789, products: [{ category: 'DATES', nameEn: 'Premium dates', nameAr: null, minPriceMinor: 5000 }] });
    const cands = [cheap, pricey];

    const zero = planRoute(input(cands, { budgetMinor: 0 }));
    expect(zero.stops).toHaveLength(2);
    expect(zero.stops.every((s) => s.spendMinor === 0 && s.spendBasis === 'ZERO_BUDGET')).toBe(true);

    const unspecified = planRoute(input(cands));
    expect(unspecified.stops.map((s) => s.spendMinor).sort()).toEqual([2000, 5000]);

    const capped = planRoute(input(cands, { budgetMinor: 3000 }));
    expect(capped.stops.map((s) => s.candidate.branchId)).toEqual([cheap.branchId]);
    expect(capped.excluded.overBudget).toBe(1);

    const tight = planRoute(input(cands, { budgetMinor: 6000 }));
    expect(tight.stops.reduce((sum, s) => sum + s.spendMinor, 0)).toBeLessThanOrEqual(6000);
    expect(tight.stops).toHaveLength(1);
  });

  it('prefers requested passport challenge stops, bounds stop count and uses one stop per business', () => {
    const near = candidate();
    const challenge = candidate({ lat: 23.13, lng: 53.79, challengeIds: ['c-1'] });
    const sameBusiness = candidate({ businessId: near.businessId, lat: 23.111, lng: 53.781 });
    const cands = [near, challenge, sameBusiness];
    const result = planRoute(input(cands, { requestedChallengeIds: ['c-1'], maxStops: 2 }));
    expect(result.stops[0].candidate.branchId).toBe(challenge.branchId);
    expect(result.stops[0].requestedChallengeMatch).toBe(true);
    expect(result.stops).toHaveLength(2);
    expect(new Set(result.stops.map((s) => s.candidate.businessId)).size).toBe(2);
  });

  it('retime truncates stops that refined travel times make infeasible', () => {
    const first = candidate();
    const second = candidate({ lat: 23.116, lng: 53.789 });
    const cands = [first, second];
    const sch = schedules(cands, { [second.branchId]: everyDay('09:00', '11:00') });
    const plan = planRoute(input(cands, { schedules: sch }));
    expect(plan.stops).toHaveLength(2);
    const slowLegs = [
      { distanceMeters: 1000, durationSeconds: 60 },
      { distanceMeters: 50_000, durationSeconds: 3 * 3600 },
    ];
    const retimed = retime(plan.stops, slowLegs, dubai('10:00'), dubai('13:00'), sch);
    expect(retimed.removed).toBe(1);
    expect(retimed.stops).toHaveLength(1);
    expect(retimed.stops[0].travelSeconds).toBe(60);
  });
});

describe('planRoute with the visitor\'s own picks', () => {
  it('never routes to a business the visitor swapped out', () => {
    const near = candidate({ lat: 23.112, lng: 53.783 });
    const other = candidate({ lat: 23.116, lng: 53.789 });
    const plan = planRoute(input([near, other], { maxStops: 1, avoidBusinessIds: [near.businessId] }));
    expect(plan.stops.map((s) => s.candidate.businessId)).toEqual([other.businessId]);
  });

  it('routes to a business the visitor picked, even when it does not match the interests', () => {
    const dates = candidate({ businessName: 'Date farm', lat: 23.112, lng: 53.783 });
    const falcons = candidate({
      businessName: 'Falconry',
      businessCategory: 'EXPERIENCES_AND_TOURS',
      lat: 23.16,
      lng: 53.82,
      products: [{ category: 'FALCONRY', nameEn: 'Falcon show', nameAr: null, minPriceMinor: 5000 }],
    });
    const plan = planRoute(input([dates, falcons], { interests: ['date'], maxStops: 1, preferBusinessIds: [falcons.businessId] }));
    expect(plan.stops.map((s) => s.candidate.businessId)).toEqual([falcons.businessId]);
    expect(plan.stops[0].preferred).toBe(true);
    expect(plan.stops[0].spendMinor).toBe(5000);
  });

  it('still keeps a picked business inside its opening hours', () => {
    const picked = candidate();
    const open = candidate({ lat: 23.116, lng: 53.789 });
    const plan = planRoute(
      input([picked, open], {
        maxStops: 1,
        preferBusinessIds: [picked.businessId],
        schedules: schedules([picked, open], { [picked.branchId]: everyDay('18:00', '22:00') }),
      }),
    );
    expect(plan.stops.map((s) => s.candidate.businessId)).toEqual([open.businessId]);
  });
});
