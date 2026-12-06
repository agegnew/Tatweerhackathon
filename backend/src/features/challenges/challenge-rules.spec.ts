import { ChallengeRules, effectiveProgress, evaluateChallenge, normalizeRules, StampFact } from './challenge-rules';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';
const C = 'c0000000-0000-4000-8000-000000000003';
const window = { startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: new Date('2027-01-31T23:59:59Z') };

let seq = 0;
function stamp(p: Partial<StampFact> & { businessId: string }): StampFact {
  seq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    kind: 'PURCHASE',
    assurance: 'MERCHANT_CONFIRMED',
    status: 'ACTIVE',
    awardedAt: new Date(`2026-12-${String(Math.min(28, 2 + seq)).padStart(2, '0')}T10:00:00Z`),
    netMerchandiseMinor: 4500,
    ...p,
  };
}

function rules(r: Partial<ChallengeRules> = {}): ChallengeRules {
  return {
    eligibleStampKinds: ['PURCHASE'],
    targetCount: 3,
    allowedAssurance: ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'],
    allowHistoricalStamps: false,
    repeatable: false,
    ruleVersion: 1,
    ...r,
  };
}

describe('challenge rule evaluation (BE-017)', () => {
  it('counts distinct merchants: repeats beyond T − D do not advance', () => {
    expect(effectiveProgress(3, 1, 3, 3)).toBe(1);
    expect(effectiveProgress(3, 2, 3, 3)).toBe(2);
    expect(effectiveProgress(5, 2, 3, 2)).toBe(3);
    expect(effectiveProgress(1, 1, 3, 1)).toBe(1);
    const r = rules({ minimumDistinctBusinesses: 3 });
    const twoAtA = [stamp({ businessId: A }), stamp({ businessId: A }), stamp({ businessId: B })];
    const ev = evaluateChallenge(r, window, twoAtA);
    expect(ev).toMatchObject({ count: 2, target: 3, distinctBusinesses: 2, completed: false, completedAt: null });
    const third = stamp({ businessId: C });
    const done = evaluateChallenge(r, window, [...twoAtA, third]);
    expect(done.completed).toBe(true);
    expect(done.count).toBe(3);
    expect(done.completedAt).toEqual(third.awardedAt);
    expect(done.completingStampIds).toHaveLength(4);
  });

  it('keeps evidence kinds distinct and honors assurance, business and minimum-spend terms', () => {
    const r = rules({ targetCount: 1, allowedAssurance: ['PROVIDER_VERIFIED'], eligibleBusinessIds: [A], minimumNetMerchandiseMinor: 5000 });
    expect(evaluateChallenge(r, window, [stamp({ businessId: A, kind: 'VISIT', netMerchandiseMinor: null, assurance: 'PROVIDER_VERIFIED' })]).count).toBe(0);
    expect(evaluateChallenge(r, window, [stamp({ businessId: A, assurance: 'MERCHANT_CONFIRMED', netMerchandiseMinor: 9000 })]).count).toBe(0);
    expect(evaluateChallenge(r, window, [stamp({ businessId: B, assurance: 'PROVIDER_VERIFIED', netMerchandiseMinor: 9000 })]).count).toBe(0);
    expect(evaluateChallenge(r, window, [stamp({ businessId: A, assurance: 'PROVIDER_VERIFIED', netMerchandiseMinor: 4999 })]).count).toBe(0);
    expect(evaluateChallenge(r, window, [stamp({ businessId: A, assurance: 'PROVIDER_VERIFIED', netMerchandiseMinor: 5000 })]).completed).toBe(true);
    expect(evaluateChallenge(r, window, [stamp({ businessId: A, assurance: 'PROVIDER_VERIFIED', status: 'REVERSED' })]).count).toBe(0);
  });

  it('applies the version window; historical stamps only when the terms allow them', () => {
    const before = stamp({ businessId: A, awardedAt: new Date('2026-11-30T23:59:59Z') });
    const after = stamp({ businessId: B, awardedAt: new Date('2027-02-01T00:00:00Z') });
    const inside = stamp({ businessId: C, awardedAt: new Date('2026-12-01T00:00:00Z') });
    expect(evaluateChallenge(rules({ targetCount: 1 }), window, [before, after]).count).toBe(0);
    expect(evaluateChallenge(rules({ targetCount: 1 }), window, [inside]).count).toBe(1);
    const historical = evaluateChallenge(rules({ targetCount: 2, allowHistoricalStamps: true }), window, [before, after, inside]);
    expect(historical.count).toBe(2);
    // Completion never predates the version start, even when built from older evidence.
    expect(historical.completedAt).toEqual(window.startsAt);
  });

  it('is deterministic regardless of input order (redelivery/reordering converge)', () => {
    const s = [stamp({ businessId: A }), stamp({ businessId: B }), stamp({ businessId: C })];
    const r = rules({ minimumDistinctBusinesses: 2 });
    const one = evaluateChallenge(r, window, s);
    const two = evaluateChallenge(r, window, [...s].reverse());
    expect(two).toEqual(one);
  });

  it('normalizes stored terms defensively (unknown values never widen eligibility)', () => {
    const n = normalizeRules({ eligibleStampKinds: ['PURCHASE', 'CASHBACK'], allowedAssurance: ['FOO'], targetCount: 0, minimumDistinctBusinesses: 9 }, 4);
    expect(n.eligibleStampKinds).toEqual(['PURCHASE']);
    expect(n.allowedAssurance).toEqual([]);
    expect(n.targetCount).toBe(1);
    expect(n.minimumDistinctBusinesses).toBe(1);
    expect(n.ruleVersion).toBe(4);
    expect(n.allowHistoricalStamps).toBe(false);
    expect(evaluateChallenge(n, window, [stamp({ businessId: A })]).count).toBe(0);
  });
});
