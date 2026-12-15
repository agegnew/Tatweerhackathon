import { GeoPoint } from '../../core/maps/geo';
import { TravelLeg } from '../../core/maps/map-provider';
import { BranchSchedule, OpenWindow, windowsBetween } from '../discovery/opening-hours';
import type { RouteCandidate } from '../discovery/discovery.service';

/** Planning assumptions (explainable and reported to the visitor through stop reasons/warnings). */
export const DEFAULT_VISIT_MINUTES = 20;
/** Longest wait for a stop to open that the planner accepts before preferring another stop. */
export const MAX_WAIT_MINUTES = 30;
export const DEFAULT_MAX_STOPS = 5;
/** Score weights in "minutes of detour worth accepting". */
const REQUESTED_CHALLENGE_WEIGHT = 60;
const INTEREST_WEIGHT = 20;
const ANY_CHALLENGE_WEIGHT = 5;
/** A business the visitor picked themselves comes first whenever it is open in time. */
const PREFERRED_WEIGHT = 300;

export type SpendBasis = 'ZERO_BUDGET' | 'LOWEST_MATCHING_PRICE' | 'NO_LISTED_PRICE';

export interface PlannerInput {
  start: GeoPoint;
  startsAt: Date;
  endsAt: Date;
  /** Normalized (trimmed, lower-case, unique) interests; empty = no interest filter. */
  interests: string[];
  /** undefined = unspecified; 0 = zero intended spend. */
  budgetMinor: number | undefined;
  maxStops: number;
  requestedChallengeIds: string[];
  candidates: RouteCandidate[];
  schedules: Map<string, BranchSchedule>;
  /** Deterministic planning leg estimate (straight-line). */
  leg: (from: GeoPoint, to: GeoPoint) => TravelLeg;
  visitMinutes?: number;
  maxWaitMinutes?: number;
  /** Businesses the visitor picked ("swap to this one"): eligible even without an interest match, and chosen first. */
  preferBusinessIds?: string[];
  /** Businesses the visitor swapped out: never planned. */
  avoidBusinessIds?: string[];
}

export interface PlannedStop {
  candidate: RouteCandidate;
  /** Planned start of the visit (after any short wait for opening). */
  arrivalAt: Date;
  departureAt: Date;
  travelSeconds: number;
  distanceMeters: number;
  waitSeconds: number;
  window: OpenWindow;
  matchedInterests: string[];
  spendMinor: number;
  spendBasis: SpendBasis;
  challengeIds: string[];
  requestedChallengeMatch: boolean;
  /** The visitor picked this business. */
  preferred: boolean;
}

export interface PlannerResult {
  stops: PlannedStop[];
  /** Why candidates within reach were not usable (for an explained empty or short result). */
  excluded: { notMatchingInterests: number; closedDuringWindow: number; overBudget: number };
}

interface Eligible {
  candidate: RouteCandidate;
  matchedInterests: string[];
  cheapestMinor: number | null;
  challengeIds: string[];
  requestedChallengeMatch: boolean;
  schedule: BranchSchedule;
  preferred: boolean;
}

/** Interests matched by the business category, a product category or a business/product name. */
export function matchInterests(candidate: RouteCandidate, interests: string[]): { matched: string[]; cheapestMinor: number | null } {
  const businessCategory = candidate.businessCategory.toLowerCase();
  const businessName = candidate.businessName.toLowerCase();
  if (!interests.length) {
    const cheapest = candidate.products.reduce<number | null>((m, p) => (m === null || p.minPriceMinor < m ? p.minPriceMinor : m), null);
    return { matched: [], cheapestMinor: cheapest };
  }
  const matched: string[] = [];
  let wholeBusiness = false;
  const relevantPrices: number[] = [];
  for (const interest of interests) {
    let hit = false;
    if (businessCategory === interest || businessName.includes(interest)) {
      hit = true;
      wholeBusiness = true;
    }
    for (const p of candidate.products) {
      if (p.category.toLowerCase() === interest || p.nameEn.toLowerCase().includes(interest) || (p.nameAr ?? '').includes(interest)) {
        hit = true;
        relevantPrices.push(p.minPriceMinor);
      }
    }
    if (hit) matched.push(interest);
  }
  const prices = wholeBusiness ? candidate.products.map((p) => p.minPriceMinor) : relevantPrices;
  return { matched, cheapestMinor: prices.length ? Math.min(...prices) : null };
}

/** First visit slot reachable from `arrival`: waits at most `maxWaitSeconds`, ends before close and `endsAt`. */
export function findSlot(
  windows: OpenWindow[],
  arrival: Date,
  endsAt: Date,
  visitSeconds: number,
  maxWaitSeconds: number,
): { start: Date; end: Date; window: OpenWindow; waitSeconds: number } | null {
  for (const w of windows) {
    if (w.closesAt <= arrival) continue;
    const start = new Date(Math.max(arrival.getTime(), w.opensAt.getTime()));
    const waitSeconds = (start.getTime() - arrival.getTime()) / 1000;
    if (waitSeconds > maxWaitSeconds) return null;
    const end = new Date(start.getTime() + visitSeconds * 1000);
    if (end <= w.closesAt && end <= endsAt) return { start, end, window: w, waitSeconds };
  }
  return null;
}

/**
 * Deterministic, explainable greedy itinerary (no LLM, 09-SYSTEM-ARCHITECTURE §7). From the current
 * position and time, every remaining eligible stop (interest match, budget fit, one stop per business) is
 * timed with the planning travel estimate and its opening windows; only stops open for the whole visit
 * inside the available time are feasible. The best feasible stop maximizes
 *   60·[requested passport challenge] + 20·(matched interests) + 5·[any challenge] − (travel + wait minutes),
 * ties broken by earlier arrival and then branch id. Repeats until maxStops or nothing is feasible.
 */
export function planRoute(input: PlannerInput): PlannerResult {
  const visitSeconds = (input.visitMinutes ?? DEFAULT_VISIT_MINUTES) * 60;
  const maxWaitSeconds = (input.maxWaitMinutes ?? MAX_WAIT_MINUTES) * 60;
  const requested = new Set(input.requestedChallengeIds);
  const preferred = new Set(input.preferBusinessIds ?? []);
  const avoided = new Set(input.avoidBusinessIds ?? []);
  const excluded = { notMatchingInterests: 0, closedDuringWindow: 0, overBudget: 0 };

  const eligible: Eligible[] = [];
  for (const candidate of input.candidates) {
    if (avoided.has(candidate.businessId)) continue;
    const schedule = input.schedules.get(candidate.branchId);
    const picked = preferred.has(candidate.businessId);
    const match = matchInterests(candidate, input.interests);
    const { matched } = match;
    // A picked business that matches none of the words is priced like a visit with no interest filter.
    const cheapestMinor = picked && !matched.length ? matchInterests(candidate, []).cheapestMinor : match.cheapestMinor;
    if (input.interests.length && !matched.length && !picked) {
      excluded.notMatchingInterests++;
      continue;
    }
    if (!schedule || !windowsBetween(schedule, input.startsAt, input.endsAt).length) {
      excluded.closedDuringWindow++;
      continue;
    }
    if (input.budgetMinor !== undefined && input.budgetMinor > 0 && cheapestMinor !== null && cheapestMinor > input.budgetMinor) {
      excluded.overBudget++;
      continue;
    }
    eligible.push({
      candidate,
      matchedInterests: matched,
      cheapestMinor,
      // Passport opportunities at this stop (shown, never imposed as a purchase).
      challengeIds: candidate.challengeIds,
      requestedChallengeMatch: candidate.challengeIds.some((id) => requested.has(id)),
      schedule,
      preferred: picked,
    });
  }

  const stops: PlannedStop[] = [];
  const usedBusinesses = new Set<string>();
  let position = input.start;
  let clock = input.startsAt;
  let remainingBudget = input.budgetMinor;

  while (stops.length < input.maxStops) {
    let best: { stop: PlannedStop; score: number } | null = null;
    for (const e of eligible) {
      if (usedBusinesses.has(e.candidate.businessId)) continue;
      let spendMinor = 0;
      let spendBasis: SpendBasis = 'NO_LISTED_PRICE';
      if (remainingBudget === 0 && input.budgetMinor === 0) {
        spendBasis = 'ZERO_BUDGET';
      } else if (e.cheapestMinor !== null) {
        if (remainingBudget !== undefined && e.cheapestMinor > remainingBudget) continue;
        spendMinor = e.cheapestMinor;
        spendBasis = 'LOWEST_MATCHING_PRICE';
      }
      const leg = input.leg(position, e.candidate.location);
      const arrival = new Date(clock.getTime() + leg.durationSeconds * 1000);
      if (arrival >= input.endsAt) continue;
      const slot = findSlot(windowsBetween(e.schedule, arrival, input.endsAt), arrival, input.endsAt, visitSeconds, maxWaitSeconds);
      if (!slot) continue;
      const score =
        (e.preferred ? PREFERRED_WEIGHT : 0) +
        (e.requestedChallengeMatch ? REQUESTED_CHALLENGE_WEIGHT : 0) +
        INTEREST_WEIGHT * e.matchedInterests.length +
        (e.candidate.challengeIds.length ? ANY_CHALLENGE_WEIGHT : 0) -
        (leg.durationSeconds + slot.waitSeconds) / 60;
      const stop: PlannedStop = {
        candidate: e.candidate,
        arrivalAt: slot.start,
        departureAt: slot.end,
        travelSeconds: leg.durationSeconds,
        distanceMeters: leg.distanceMeters,
        waitSeconds: slot.waitSeconds,
        window: slot.window,
        matchedInterests: e.matchedInterests,
        spendMinor,
        spendBasis,
        challengeIds: e.challengeIds,
        requestedChallengeMatch: e.requestedChallengeMatch,
        preferred: e.preferred,
      };
      if (
        !best ||
        score > best.score ||
        (score === best.score &&
          (stop.arrivalAt < best.stop.arrivalAt ||
            (stop.arrivalAt.getTime() === best.stop.arrivalAt.getTime() && stop.candidate.branchId < best.stop.candidate.branchId)))
      ) {
        best = { stop, score };
      }
    }
    if (!best) break;
    stops.push(best.stop);
    usedBusinesses.add(best.stop.candidate.businessId);
    position = best.stop.candidate.location;
    clock = best.stop.departureAt;
    if (remainingBudget !== undefined) remainingBudget -= best.stop.spendMinor;
  }
  return { stops, excluded };
}

/**
 * Re-times an already chosen sequence with refined leg durations (e.g. from the map provider). Stops that
 * would no longer fit their opening windows or the available time are cut from the first infeasible one,
 * so the remaining prefix keeps valid consecutive legs.
 */
export function retime(
  stops: PlannedStop[],
  legs: TravelLeg[],
  startsAt: Date,
  endsAt: Date,
  schedules: Map<string, BranchSchedule>,
  visitMinutes = DEFAULT_VISIT_MINUTES,
  maxWaitMinutes = MAX_WAIT_MINUTES,
): { stops: PlannedStop[]; removed: number } {
  const out: PlannedStop[] = [];
  let clock = startsAt;
  for (let i = 0; i < stops.length; i++) {
    const leg = legs[i];
    const schedule = schedules.get(stops[i].candidate.branchId);
    if (!leg || !schedule) break;
    const arrival = new Date(clock.getTime() + leg.durationSeconds * 1000);
    const slot =
      arrival < endsAt ? findSlot(windowsBetween(schedule, arrival, endsAt), arrival, endsAt, visitMinutes * 60, maxWaitMinutes * 60) : null;
    if (!slot) break;
    out.push({
      ...stops[i],
      arrivalAt: slot.start,
      departureAt: slot.end,
      travelSeconds: leg.durationSeconds,
      distanceMeters: leg.distanceMeters,
      waitSeconds: slot.waitSeconds,
      window: slot.window,
    });
    clock = slot.end;
  }
  return { stops: out, removed: stops.length - out.length };
}
