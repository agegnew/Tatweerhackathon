import { buildImpact, ImpactRow } from './impact-report';
import { IMPACT_DEFINITIONS, IMPACT_WARNINGS, WARNINGS } from './metric-definitions';

// The verified local demo sample (admin-programs §6.1): 3 earning businesses, 9 recorded orders, AED 295 gross.
const sample: ImpactRow = {
  verifiedBusinesses: 4, pendingBusinesses: 0, includesDemoBusinesses: true, earningBusinesses: 3, simulatedEarningBusinesses: 1,
  newlyEarningBusinesses: 3, largestBusinessShareBp: 8077, campaignBusinesses: 4, recordedCompletedOrders: 9, recordedGrossMinor: 29500,
  recordedRefundedMinor: 3500, simulatedCompletedOrders: 2, simulatedGrossMinor: 12500, simulatedRefundedMinor: 6000, recordedInStoreNetMinor: 26000,
  recordedOnlineNetMinor: 0, guestOrders: 1, customers: 3, multiBusinessCustomers: 1, customerOrders: 8, repeatOrders: 3, continuedOnlineRecorded: 0,
  continuedOnlineSimulated: 0, passportsStarted: 3, stampCollectors: 3, recordedStampsAwarded: 13, simulatedStampsAwarded: 2, rewardsRedeemed: 1,
  followsAdded: 0, marketingOptIns: 0, reviewsPublished: 1, averageRating: 4, eventsPublished: 0, postsPublished: 0, boxesSold: 0, boxSalesMinor: 0,
  sponsorUsedMinor: 0, merchantPayoutsAgreedMinor: 0, boxBusinesses: 0, merchantPayoutsReleasedMinor: 0, sponsorCommittedMinor: 0,
};
const window = { from: new Date('2026-12-01T00:00:00+04:00'), to: new Date('2026-12-15T00:00:00+04:00') };
const build = (row: Partial<ImpactRow> = {}) =>
  buildImpact({ regionId: 'r', timezone: 'Asia/Dubai', window, now: new Date('2026-12-14T10:00:00Z') }, { ...sample, ...row }, []);

describe('buildImpact', () => {
  it('nests the sample into the contract shape', () => {
    const d = build();
    expect(d).toMatchObject({ from: '2026-11-30T20:00:00.000Z', to: '2026-12-14T20:00:00.000Z', generatedAt: '2026-12-14T10:00:00.000Z', currency: 'AED' });
    expect(d.gains.recorded).toEqual({
      completedOrders: 9, grossMinor: 29500, refundedMinor: 3500, netMinor: 26000, inStoreNetMinor: 26000, onlineNetMinor: 0,
      averageNetPerEarningBusinessMinor: 8666,
    });
    expect(d.gains.simulated).toEqual({ completedOrders: 2, grossMinor: 12500, refundedMinor: 6000, netMinor: 6500 });
    expect(d.gains.liwaBox.isSimulated).toBe(true);
    expect(d.proof.continuedOnlineOrders).toEqual({ recorded: 0, simulated: 0 });
    expect(d.proof.stampsAwarded).toEqual({ recorded: 13, simulated: 2 });
    expect(d.definitions).toEqual(IMPACT_DEFINITIONS);
    expect(d.warnings).toEqual([IMPACT_WARNINGS.demoBusinesses, WARNINGS.simulated, WARNINGS.unclaimedGuests(1), IMPACT_WARNINGS.smallNumbers]);
    expect(d.warningCodes).toEqual(['DEMO_BUSINESSES', 'SIMULATED', 'UNCLAIMED_GUESTS', 'SMALL_NUMBERS']);
  });

  it('defines every figure it returns', () => {
    const d = build();
    const paths: string[] = [];
    const walk = (o: Record<string, unknown>, prefix: string) => {
      for (const [k, v] of Object.entries(o)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) walk(v as Record<string, unknown>, `${prefix}${k}.`);
        else paths.push(`${prefix}${k}`);
      }
    };
    walk({ who: d.who, gains: d.gains, proof: d.proof }, '');
    const defined = (p: string) => IMPACT_DEFINITIONS[p] !== undefined || IMPACT_DEFINITIONS[p.split('.').slice(0, -1).join('.')] !== undefined;
    expect(paths.filter((p) => !defined(p) && p !== 'gains.liwaBox.isSimulated')).toEqual([]);
  });

  it('clamps the share, has no average without earners, and warns about simulated box money and empty periods', () => {
    expect(build({ largestBusinessShareBp: 12000 }).who.largestBusinessShareBp).toBe(10000);
    expect(build({ largestBusinessShareBp: null }).who.largestBusinessShareBp).toBeNull();
    const empty = build({
      includesDemoBusinesses: false, earningBusinesses: 0, customers: 0, recordedCompletedOrders: 0, recordedGrossMinor: 0, recordedRefundedMinor: 0,
      simulatedCompletedOrders: 0, guestOrders: 0, boxesSold: 2,
    });
    expect(empty.gains.recorded.averageNetPerEarningBusinessMinor).toBeNull();
    expect(empty.warnings).toEqual([WARNINGS.simulated, IMPACT_WARNINGS.smallNumbers, WARNINGS.noSales]);
    expect(empty.warningCodes).toEqual(['SIMULATED', 'SMALL_NUMBERS', 'NO_SALES']);
    const large = build({ includesDemoBusinesses: false, earningBusinesses: 5, customers: 10, simulatedCompletedOrders: 0, guestOrders: 0 });
    expect(large.warnings).toEqual([]);
    expect(large.warningCodes).toEqual([]);
  });

  it('gives every warning a stable code in the same order, with no numbers in the codes', () => {
    for (const row of [{}, { guestOrders: 7 }, { includesDemoBusinesses: false, recordedCompletedOrders: 0, simulatedCompletedOrders: 0, boxesSold: 0 }]) {
      const d = build(row);
      expect(d.warningCodes).toHaveLength(d.warnings.length);
      for (const code of d.warningCodes) expect(code).toMatch(/^[A-Z_]+$/);
    }
    const guests = build({ guestOrders: 7 });
    expect(guests.warnings[guests.warningCodes.indexOf('UNCLAIMED_GUESTS')]).toBe(WARNINGS.unclaimedGuests(7));
    expect(guests.proof.guestOrders).toBe(7);
  });
});
