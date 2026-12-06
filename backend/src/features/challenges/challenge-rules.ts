/**
 * Deterministic challenge-rule evaluation over passport facts (07-PASSPORT §5, BR-027, BE-017). Pure functions:
 * the same stamps and the same frozen version terms always give the same progress, so redelivered or reordered
 * stamp events converge by recomputation instead of blind increments.
 *
 * Counting rule for a version with target T and minimum distinct businesses D (D ≤ T, default 1):
 *   qualifying stamps Q = ACTIVE stamps whose kind, business, assurance, purchase net value and award time satisfy
 *   the terms; c = |Q|, d = distinct businesses in Q.
 *   progress = min(T, c, d + (T − D))   — at most T − D stamps may repeat a business already counted.
 *   completed ⇔ progress = T.
 * Evidence kinds stay distinct: a visit never satisfies a purchase-only version (BR-027).
 */

export const STAMP_KINDS = ['PURCHASE', 'VISIT', 'EXPERIENCE'] as const;
export type StampKind = (typeof STAMP_KINDS)[number];
export const ASSURANCE_LEVELS = ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'] as const;
export type AssuranceLevel = (typeof ASSURANCE_LEVELS)[number];

export interface ChallengeRules {
  eligibleStampKinds: StampKind[];
  eligibleBusinessIds?: string[];
  minimumNetMerchandiseMinor?: number;
  minimumDistinctBusinesses?: number;
  targetCount: number;
  allowedAssurance: AssuranceLevel[];
  /** true: stamps awarded before the version starts also count; false: only evidence inside the active window. */
  allowHistoricalStamps: boolean;
  repeatable: false;
  ruleVersion: number;
}

export interface ChallengeWindow {
  startsAt: Date;
  endsAt: Date;
}

/** One passport stamp as seen by the evaluator. */
export interface StampFact {
  id: string;
  businessId: string;
  kind: StampKind;
  assurance: AssuranceLevel;
  status: 'ACTIVE' | 'REVERSED';
  awardedAt: Date;
  /** Current eligible merchandise of a purchase (after confirmed refunds, original tax treatment); null otherwise. */
  netMerchandiseMinor: number | null;
}

export interface ChallengeEvaluation {
  /** Qualifying stamps in award order (challenge evidence). */
  qualifyingStampIds: string[];
  /** Effective progress, 0..target. */
  count: number;
  target: number;
  distinctBusinesses: number;
  completed: boolean;
  /** When the evidence first met the terms: max(startsAt, award time of the completing stamp); null if incomplete. */
  completedAt: Date | null;
  /** The earliest qualifying stamps that together completed the version (grant evidence). */
  completingStampIds: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function intIn(v: unknown, min: number, max: number): number | undefined {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max ? v : undefined;
}

/**
 * Normalizes stored rules (frozen version terms). Defensive: unknown kinds/assurances are dropped, an empty
 * eligibility list stays empty (nothing qualifies) rather than widening the terms.
 */
export function normalizeRules(raw: unknown, version = 1): ChallengeRules {
  const r = isRecord(raw) ? raw : {};
  const kinds = Array.isArray(r.eligibleStampKinds)
    ? [...new Set(r.eligibleStampKinds.filter((k): k is StampKind => (STAMP_KINDS as readonly unknown[]).includes(k)))]
    : [];
  const assurance = Array.isArray(r.allowedAssurance)
    ? [...new Set(r.allowedAssurance.filter((a): a is AssuranceLevel => (ASSURANCE_LEVELS as readonly unknown[]).includes(a)))]
    : [];
  const target = intIn(r.targetCount, 1, 1000) ?? 1;
  const rules: ChallengeRules = {
    eligibleStampKinds: kinds,
    targetCount: target,
    allowedAssurance: assurance,
    allowHistoricalStamps: r.allowHistoricalStamps === true,
    repeatable: false,
    ruleVersion: intIn(r.ruleVersion, 1, 1_000_000) ?? version,
  };
  if (Array.isArray(r.eligibleBusinessIds)) {
    rules.eligibleBusinessIds = [...new Set(r.eligibleBusinessIds.filter((b): b is string => typeof b === 'string'))];
  }
  const min = intIn(r.minimumNetMerchandiseMinor, 0, 9_000_000_000_000);
  if (min !== undefined) rules.minimumNetMerchandiseMinor = min;
  const distinct = intIn(r.minimumDistinctBusinesses, 1, 100);
  if (distinct !== undefined) rules.minimumDistinctBusinesses = Math.min(distinct, target);
  return rules;
}

/** Whether one stamp is eligible evidence for the version (kind, business, assurance, value, time window). */
export function stampQualifies(rules: ChallengeRules, window: ChallengeWindow, s: StampFact): boolean {
  if (s.status !== 'ACTIVE') return false;
  if (!rules.eligibleStampKinds.includes(s.kind)) return false;
  if (!rules.allowedAssurance.includes(s.assurance)) return false;
  if (rules.eligibleBusinessIds && !rules.eligibleBusinessIds.includes(s.businessId)) return false;
  const at = s.awardedAt.getTime();
  if (at > window.endsAt.getTime()) return false;
  if (!rules.allowHistoricalStamps && at < window.startsAt.getTime()) return false;
  if (s.kind === 'PURCHASE' && rules.minimumNetMerchandiseMinor !== undefined) {
    if (s.netMerchandiseMinor === null || s.netMerchandiseMinor < rules.minimumNetMerchandiseMinor) return false;
  }
  return true;
}

/** min(T, c, d + (T − D)): progress toward T stamps of which at least D come from distinct businesses. */
export function effectiveProgress(count: number, distinct: number, target: number, minimumDistinct: number): number {
  const d = Math.min(Math.max(1, minimumDistinct), target);
  return Math.max(0, Math.min(target, count, distinct + (target - d)));
}

export function evaluateChallenge(rules: ChallengeRules, window: ChallengeWindow, stamps: StampFact[]): ChallengeEvaluation {
  const target = rules.targetCount;
  const minDistinct = rules.minimumDistinctBusinesses ?? 1;
  const qualifying = stamps
    .filter((s) => stampQualifies(rules, window, s))
    .sort((a, b) => a.awardedAt.getTime() - b.awardedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  let completedAt: Date | null = null;
  let completingStampIds: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < qualifying.length; i++) {
    seen.add(qualifying[i].businessId);
    if (effectiveProgress(i + 1, seen.size, target, minDistinct) >= target) {
      const at = Math.max(window.startsAt.getTime(), qualifying[i].awardedAt.getTime());
      completedAt = new Date(at);
      completingStampIds = qualifying.slice(0, i + 1).map((s) => s.id);
      break;
    }
  }
  const distinct = new Set(qualifying.map((s) => s.businessId)).size;
  const count = effectiveProgress(qualifying.length, distinct, target, minDistinct);
  return {
    qualifyingStampIds: qualifying.map((s) => s.id),
    count,
    target,
    distinctBusinesses: distinct,
    completed: count >= target,
    completedAt,
    completingStampIds,
  };
}
