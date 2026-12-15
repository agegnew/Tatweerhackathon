import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { DomainError, Errors } from '../../core/http/errors';
import { decodeCursor, paginate } from '../../core/http/pagination';
import { JobRegistry } from '../../core/jobs/job-registry';
import { GeoPoint } from '../../core/maps/geo';
import { TravelMode } from '../../core/maps/map-provider';
import { TravelEstimateOutcome, TravelEstimator } from '../../core/maps/travel-estimator';
import { Actor, actorScope, requireUserId } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { DiscoveryService } from '../discovery/discovery.service';
import { BranchSchedule, isOpenThroughout } from '../discovery/opening-hours';
import { OpeningHoursService } from '../discovery/opening-hours.service';
import { localTimeOf } from '../discovery/time-zone';
import { DEFAULT_MAX_STOPS, DEFAULT_VISIT_MINUTES, MAX_WAIT_MINUTES, PlannedStop, planRoute, PlannerResult, retime } from './route-planner';

export interface RouteRequestInput {
  regionId: string;
  start: GeoPoint;
  startsAt: string;
  availableMinutes: number;
  budgetMinor?: number;
  interests: string[];
  travelMode: TravelMode;
  maxStops?: number;
  challengeIds?: string[];
  /** Businesses the visitor picked to keep or swap in. */
  preferBusinessIds?: string[];
  /** Businesses the visitor swapped out. */
  avoidBusinessIds?: string[];
}

export interface RouteStopDto {
  branchId: string;
  businessId: string;
  arrivalAt: string;
  departureAt: string;
  travelSeconds?: number;
  visitMinutes: number;
  estimatedSpendMinor: number;
  reason: string;
  challengeIds?: string[];
}

export interface RoutePreviewDto {
  id: string;
  stops: RouteStopDto[];
  estimatedTravelSeconds?: number;
  estimatedSpendMinor: number;
  travelEstimateStatus: 'AVAILABLE' | 'UNAVAILABLE';
  warnings: string[];
  expiresAt: string;
}

/** Preview lifetime; saveRoute must use a preview before it expires. */
export const PREVIEW_TTL_MINUTES = 30;
/** Saved plans are kept for this long after the planned end, then purged (no indefinite location data). */
export const SAVED_PLAN_RETENTION_DAYS = 30;
/** startsAt may lag "now" slightly (client clock skew) and plan at most this far ahead. */
const STARTS_AT_PAST_TOLERANCE_MS = 5 * 60_000;
const STARTS_AT_MAX_AHEAD_DAYS = 30;
/** Search radius cap (metres) for candidate stops, per travel mode. */
export const MAX_RADIUS_METERS: Record<TravelMode, number> = { DRIVING: 100_000, WALKING: 10_000 };
/** Abuse controls (not business rules): previews per session and per IP. */
export const PREVIEW_LIMIT_PER_SESSION = { limit: 20, windowSeconds: 60 };
export const PREVIEW_LIMIT_PER_IP = { limit: 60, windowSeconds: 60 };
const PURGE_JOB = 'routes.purge-expired';
const EXACT_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function aed(minor: number): string {
  return `AED ${(minor / 100).toFixed(2)}`;
}

function clip(text: string, max = 500): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * Smart Explorer Route (BE-023). Deterministic and explainable: candidates come from the public discovery
 * projection (verified business, active branch, valid stall dates), are filtered by interests and budget,
 * checked against opening windows for the whole visit, and timed with labeled travel estimates. The service
 * stores only previews/plans of public stops: never the start coordinates or any movement history.
 */
@Injectable()
export class RoutesService implements OnModuleInit {
  constructor(
    private readonly db: Db,
    private readonly discovery: DiscoveryService,
    private readonly hours: OpeningHoursService,
    private readonly travel: TravelEstimator,
    private readonly limiter: RateLimiter,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register({
      name: PURGE_JOB,
      intervalMs: 10 * 60_000,
      run: async () => {
        await this.purgeExpired();
      },
    });
  }

  /** Deletes expired previews and saved plans past their retention, in bounded batches. */
  async purgeExpired(): Promise<{ previews: number; plans: number }> {
    const previews = await this.db.exec(
      `DELETE FROM route_previews WHERE id IN (SELECT id FROM route_previews WHERE expires_at <= now() LIMIT 5000)`,
    );
    const plans = await this.db.exec(`DELETE FROM route_plans WHERE id IN (SELECT id FROM route_plans WHERE expires_at <= now() LIMIT 5000)`);
    return { previews: previews.rowCount, plans: plans.rowCount };
  }

  /**
   * `rateLimited: false` is for in-process callers that enforce their own, stricter limits (the Liwa Guide), so their
   * plans do not use up the visitor's budget for this endpoint.
   */
  async preview(actor: Actor, input: RouteRequestInput, now = new Date(), opts: { rateLimited?: boolean } = {}): Promise<RoutePreviewDto> {
    const scope = actorScope(actor);
    // CSRF already requires a user or guest session; keep a defensive check for the preview owner scope.
    if (!scope) throw Errors.sessionRequired();
    if (opts.rateLimited !== false) {
      this.limiter.consume('route-preview:session', scope, PREVIEW_LIMIT_PER_SESSION.limit, PREVIEW_LIMIT_PER_SESSION.windowSeconds);
      if (actor.ip) this.limiter.consume('route-preview:ip', actor.ip, PREVIEW_LIMIT_PER_IP.limit, PREVIEW_LIMIT_PER_IP.windowSeconds);
    }

    const startsAt = new Date(input.startsAt);
    if (startsAt.getTime() < now.getTime() - STARTS_AT_PAST_TOLERANCE_MS) {
      throw Errors.validation('Request validation failed', [{ field: 'startsAt', code: 'too_small', message: 'startsAt must not be in the past' }]);
    }
    if (startsAt.getTime() > now.getTime() + STARTS_AT_MAX_AHEAD_DAYS * 86_400_000) {
      throw Errors.validation('Request validation failed', [
        { field: 'startsAt', code: 'too_big', message: `startsAt must be within ${STARTS_AT_MAX_AHEAD_DAYS} days` },
      ]);
    }
    const region = await this.discovery.activeRegion(input.regionId);
    if (!region) throw Errors.notFound('Region not found');

    const endsAt = new Date(startsAt.getTime() + input.availableMinutes * 60_000);
    const interests = [...new Set(input.interests.map((i) => i.trim().toLowerCase()).filter(Boolean))];
    const requestedChallengeIds = [...new Set(input.challengeIds ?? [])];
    const maxStops = input.maxStops ?? DEFAULT_MAX_STOPS;
    const assumption = this.travel.planningAssumption(input.travelMode);
    // One-way straight-line reach within the available time under the planning assumption, capped.
    const reach = ((assumption.speedKmh * 1000) / 3600) * input.availableMinutes * 60 / assumption.detourFactor;
    const radiusMeters = Math.round(Math.min(MAX_RADIUS_METERS[input.travelMode], reach));

    const candidates = await this.discovery.findRouteCandidates({
      regionId: region.id,
      center: input.start,
      radiusMeters,
      from: startsAt,
      to: endsAt,
    });
    const schedules = await this.hours.loadSchedules(
      candidates.map((c) => c.branchId),
      { from: startsAt, to: endsAt },
    );
    const plan: PlannerResult = planRoute({
      start: input.start,
      startsAt,
      endsAt,
      interests,
      budgetMinor: input.budgetMinor,
      maxStops,
      requestedChallengeIds,
      candidates,
      schedules,
      leg: (from, to) => this.travel.planningLeg(from, to, input.travelMode),
      preferBusinessIds: input.preferBusinessIds,
      avoidBusinessIds: input.avoidBusinessIds,
    });

    let stops = plan.stops;
    let removedAfterEstimate = 0;
    let estimate: TravelEstimateOutcome | null = null;
    if (stops.length) {
      estimate = await this.travel.estimateLegs([input.start, ...stops.map((s) => s.candidate.location)], input.travelMode);
      if (estimate.status === 'AVAILABLE' && estimate.basis === 'PROVIDER_ESTIMATE') {
        const retimed = retime(stops, estimate.legs, startsAt, endsAt, schedules);
        stops = retimed.stops;
        removedAfterEstimate = retimed.removed;
      }
    }
    const travelStatus: 'AVAILABLE' | 'UNAVAILABLE' = estimate?.status ?? 'AVAILABLE';
    const showTravel = travelStatus === 'AVAILABLE';

    const stopDtos = stops.map((s) => this.toStopDto(s, schedules.get(s.candidate.branchId)?.timezone ?? region.timezone, showTravel, input.budgetMinor));
    const warnings = this.warnings({
      input,
      estimate,
      plan,
      stops,
      removedAfterEstimate,
      requestedChallengeIds,
      reachableChallengeIds: new Set(candidates.flatMap((c) => c.challengeIds)),
    });
    const estimatedSpendMinor = stops.reduce((sum, s) => sum + s.spendMinor, 0);
    const estimatedTravelSeconds = showTravel ? stops.reduce((sum, s) => sum + s.travelSeconds, 0) : undefined;
    const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MINUTES * 60_000);

    const preferences = {
      startsAt: startsAt.toISOString(),
      availableMinutes: input.availableMinutes,
      travelMode: input.travelMode,
      interests,
      ...(input.budgetMinor !== undefined ? { budgetMinor: input.budgetMinor } : {}),
      maxStops,
      challengeIds: requestedChallengeIds,
      visitMinutes: DEFAULT_VISIT_MINUTES,
    };
    const row = await this.db.one<{ id: string }>(
      `INSERT INTO route_previews(actor_scope, region_id, preferences, stops, estimated_travel_seconds, estimated_spend_minor,
                                  travel_estimate_status, warnings, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        scope,
        region.id,
        JSON.stringify(preferences),
        JSON.stringify(stopDtos),
        estimatedTravelSeconds ?? null,
        estimatedSpendMinor,
        travelStatus,
        JSON.stringify(warnings),
        expiresAt,
      ],
    );
    const dto: RoutePreviewDto = {
      id: row.id,
      stops: stopDtos,
      estimatedSpendMinor,
      travelEstimateStatus: travelStatus,
      warnings,
      expiresAt: expiresAt.toISOString(),
    };
    if (estimatedTravelSeconds !== undefined) dto.estimatedTravelSeconds = estimatedTravelSeconds;
    return dto;
  }

  private toStopDto(s: PlannedStop, timezone: string, showTravel: boolean, budgetMinor: number | undefined): RouteStopDto {
    const parts: string[] = [];
    if (s.matchedInterests.length) parts.push(`Matches your interests: ${s.matchedInterests.join(', ')}.`);
    else if (s.preferred) parts.push('Your pick.');
    else parts.push(`Verified local business (${s.candidate.businessCategory.toLowerCase()}).`);
    const opensLocal = localTimeOf(s.window.opensAt, timezone);
    const closesLocal = localTimeOf(s.window.closesAt, timezone);
    parts.push(`Open ${opensLocal}–${closesLocal} (${timezone}); planned visit ${localTimeOf(s.arrivalAt, timezone)}–${localTimeOf(s.departureAt, timezone)}.`);
    if (s.waitSeconds > 0) parts.push(`Opens at ${opensLocal}; arrive then.`);
    if (s.requestedChallengeMatch) parts.push('Counts toward your selected passport challenge (no purchase required to visit).');
    else if (s.challengeIds.length) parts.push('Passport challenge opportunity (optional).');
    if (s.spendBasis === 'ZERO_BUDGET') parts.push('No purchase planned (zero budget).');
    else if (s.spendBasis === 'LOWEST_MATCHING_PRICE') {
      parts.push(`Estimated spend ${aed(s.spendMinor)} (lowest listed ${s.matchedInterests.length ? 'matching ' : ''}item; not a price promise).`);
    } else parts.push(budgetMinor === undefined ? 'No listed price; spend not estimated.' : 'No listed price; no spend planned.');
    const dto: RouteStopDto = {
      branchId: s.candidate.branchId,
      businessId: s.candidate.businessId,
      arrivalAt: s.arrivalAt.toISOString(),
      departureAt: s.departureAt.toISOString(),
      visitMinutes: Math.round((s.departureAt.getTime() - s.arrivalAt.getTime()) / 60_000),
      estimatedSpendMinor: s.spendMinor,
      reason: clip(parts.join(' ')),
    };
    if (showTravel) dto.travelSeconds = s.travelSeconds;
    if (s.challengeIds.length) dto.challengeIds = s.challengeIds;
    return dto;
  }

  private warnings(ctx: {
    input: RouteRequestInput;
    estimate: TravelEstimateOutcome | null;
    plan: PlannerResult;
    stops: PlannedStop[];
    removedAfterEstimate: number;
    requestedChallengeIds: string[];
    reachableChallengeIds: Set<string>;
  }): string[] {
    const { input, estimate } = ctx;
    const mode = input.travelMode.toLowerCase();
    const assumption = this.travel.planningAssumption(input.travelMode);
    const out: string[] = [];
    if (estimate?.status === 'UNAVAILABLE') {
      out.push(
        `ROUTE_ESTIMATE_UNAVAILABLE: The map service did not return travel times (${estimate.failureReason ?? 'unavailable'}). ` +
          `Stops are ordered and scheduled with a conservative straight-line assumption (${assumption.speedKmh} km/h ${mode}, ` +
          `${assumption.detourFactor}× direct distance); no travel times are shown. Check directions before travelling.`,
      );
    } else if (estimate?.basis === 'PROVIDER_ESTIMATE') {
      out.push(`TRAVEL_ESTIMATE_PROVIDER: Travel times are ${estimate.provider} ${mode} estimates rounded up to whole minutes; they are not guarantees.`);
    } else {
      out.push(
        `TRAVEL_ESTIMATE_STRAIGHT_LINE: Travel times are straight-line estimates assuming an average ${assumption.speedKmh} km/h ${mode} ` +
          `over ${assumption.detourFactor}× the direct distance, rounded up to whole minutes. They are not live navigation or traffic times.`,
      );
    }
    out.push(
      `OPENING_HOURS_CHECKED: Opening hours and temporary-stall dates were checked when this preview was created; ` +
        `each visit assumes ${DEFAULT_VISIT_MINUTES} minutes and waits of at most ${MAX_WAIT_MINUTES} minutes. Recheck before travelling.`,
    );
    if (input.budgetMinor === 0) {
      out.push('ZERO_BUDGET: A zero budget means no purchases are planned; stops are suggested for visiting only.');
    } else {
      out.push(
        'SPEND_ESTIMATE: Spending estimates use the lowest listed price of a matching item; they are not a guarantee of total trip cost' +
          (input.budgetMinor !== undefined ? `, and your ${aed(input.budgetMinor)} budget is a preference, not a promise that purchases or travel are covered.` : '.'),
      );
    }
    if (ctx.plan.excluded.overBudget > 0) {
      out.push(`BUDGET_EXCLUDED: ${ctx.plan.excluded.overBudget} stop(s) were skipped because their lowest listed price exceeds your budget.`);
    }
    if (ctx.removedAfterEstimate > 0) {
      out.push(
        `STOPS_REMOVED_AFTER_TRAVEL_ESTIMATE: ${ctx.removedAfterEstimate} stop(s) were removed because estimated travel times would reach them after closing or after your available time.`,
      );
    }
    if (!ctx.stops.length) {
      const e = ctx.plan.excluded;
      out.push(
        `NO_ELIGIBLE_STOPS: No open, verified stop fits your interests, budget and time window within reach ` +
          `(${e.notMatchingInterests} not matching interests, ${e.closedDuringWindow} closed during the window, ${e.overBudget} over budget). ` +
          'Try more interests, a longer time window, a different start time or another start point.',
      );
    }
    const unreachable = ctx.requestedChallengeIds.filter((id) => !ctx.stops.some((s) => s.candidate.challengeIds.includes(id)));
    if (unreachable.length) {
      const known = unreachable.filter((id) => ctx.reachableChallengeIds.has(id));
      out.push(
        clip(
          `CHALLENGE_NOT_IN_ROUTE: No open participating stop within reach could be scheduled for passport challenge(s) ${unreachable.join(', ')}` +
            (known.length < unreachable.length ? ' (some are not active participating challenges in this region).' : '.'),
        ),
      );
    }
    return out.map((w) => clip(w));
  }

  /** Saves the caller's own unexpired preview as a route plan (public stops only). Idempotent per preview. */
  async save(actor: Actor, previewId: string, now = new Date()): Promise<RoutePreviewDto> {
    const userId = requireUserId(actor);
    const scopes = [`user:${userId}`, ...(actor.guestSession ? [`guest:${actor.guestSession.id}`] : [])];
    return this.db.transaction(async () => {
      const preview = await this.db.maybeOne(
        `SELECT * FROM route_previews WHERE id = $1 AND actor_scope = ANY($2::text[]) FOR UPDATE`,
        [previewId, scopes],
      );
      if (!preview) throw Errors.notFound('Route preview not found');
      const existing = await this.db.maybeOne(`SELECT * FROM route_plans WHERE user_id = $1 AND source_preview_id = $2`, [userId, previewId]);
      if (existing) return this.toPlanDto(existing, []);
      if (new Date(preview.expires_at) <= now) {
        throw Errors.gone('ROUTE_PREVIEW_EXPIRED', 'This route preview has expired; generate a new preview');
      }
      const stops = preview.stops as RouteStopDto[];
      if (!stops.length) throw Errors.unprocessable('ROUTE_EMPTY', 'The preview has no stops to save');
      const [unavailable] = await this.unavailableStops([stops]);
      if (unavailable.length) {
        throw new DomainError(
          409,
          'ROUTE_STOPS_CHANGED',
          'Some stops are no longer open or published for the planned time; generate a new preview',
          unavailable.map((branchId) => ({ field: 'stops', code: 'STOP_UNAVAILABLE', branchId })),
        );
      }
      const lastDeparture = Math.max(...stops.map((s) => new Date(s.departureAt).getTime()));
      const expiresAt = new Date(lastDeparture + SAVED_PLAN_RETENTION_DAYS * 86_400_000);
      const plan = await this.db.one(
        `INSERT INTO route_plans(user_id, region_id, preferences, stops, estimated_travel_seconds, estimated_spend_minor, expires_at,
                                 travel_estimate_status, warnings, source_preview_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [
          userId,
          preview.region_id,
          JSON.stringify(preview.preferences),
          JSON.stringify(stops),
          preview.estimated_travel_seconds,
          preview.estimated_spend_minor,
          expiresAt,
          preview.travel_estimate_status,
          JSON.stringify(preview.warnings),
          previewId,
        ],
      );
      return this.toPlanDto(plan, []);
    });
  }

  /** The caller's unexpired saved plans, newest first, annotated with stops that became unavailable. */
  async listSaved(actor: Actor, page: { cursor?: string; limit: number }): Promise<{ items: RoutePreviewDto[]; nextCursor: string | null }> {
    const userId = requireUserId(actor);
    const cursor = decodeCursor(page.cursor);
    // The key is the exact (microsecond) UTC timestamp text, so rows created within one millisecond are never skipped.
    if (cursor && (typeof cursor.k !== 'string' || !EXACT_TIMESTAMP_RE.test(cursor.k) || !UUID_RE.test(cursor.id))) {
      throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    }
    const params: unknown[] = [userId, page.limit + 1];
    let cursorSql = '';
    if (cursor) {
      params.push(cursor.k, cursor.id);
      cursorSql = `AND (created_at, id) < ($3::timestamptz, $4::uuid)`;
    }
    const rows = await this.db.query(
      `SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key
         FROM route_plans WHERE user_id = $1 AND expires_at > now() ${cursorSql}
        ORDER BY created_at DESC, id DESC LIMIT $2`,
      params,
    );
    const { items, nextCursor } = paginate(rows as Array<Row & { id: string }>, page.limit, (r) => r.created_key as string);
    const unavailable = await this.unavailableStops(items.map((r) => r.stops as RouteStopDto[]));
    return { items: items.map((r, i) => this.toPlanDto(r, unavailable[i])), nextCursor };
  }

  /**
   * For each plan, branch ids of stops that are no longer publicly visible at their planned arrival or no
   * longer open for their whole planned visit (T-033: the visitor sees updated availability).
   */
  private async unavailableStops(plans: RouteStopDto[][]): Promise<string[][]> {
    const visits = plans.flatMap((stops, plan) =>
      stops.map((s) => ({ plan, branchId: s.branchId, from: new Date(s.arrivalAt), to: new Date(s.departureAt) })),
    );
    const result: string[][] = plans.map(() => []);
    if (!visits.length) return result;
    const visible = await this.discovery.visibleAt(visits.map((v) => ({ branchId: v.branchId, at: v.from })));
    const visibleVisits = visits.filter((_, i) => visible.has(i));
    const from = new Date(Math.min(...visits.map((v) => v.from.getTime())));
    const to = new Date(Math.max(...visits.map((v) => v.to.getTime())));
    const branchIds = [...new Set(visibleVisits.map((v) => v.branchId))];
    const schedules = new Map<string, BranchSchedule>();
    for (let i = 0; i < branchIds.length; i += 500) {
      for (const [id, s] of await this.hours.loadSchedules(branchIds.slice(i, i + 500), { from, to })) schedules.set(id, s);
    }
    visits.forEach((v, i) => {
      const schedule = schedules.get(v.branchId);
      if (!visible.has(i) || !schedule || !isOpenThroughout(schedule, v.from, v.to)) result[v.plan].push(v.branchId);
    });
    return result;
  }

  private toPlanDto(r: Row, unavailableBranchIds: string[]): RoutePreviewDto {
    const warnings = [...((r.warnings ?? []) as string[])];
    for (const branchId of unavailableBranchIds) {
      warnings.push(`STOP_UNAVAILABLE: The stop at branch ${branchId} is no longer open or published for its planned time; regenerate the route.`);
    }
    const dto: RoutePreviewDto = {
      id: r.id,
      stops: r.stops as RouteStopDto[],
      estimatedSpendMinor: Number(r.estimated_spend_minor ?? 0),
      travelEstimateStatus: r.travel_estimate_status,
      warnings,
      expiresAt: new Date(r.expires_at).toISOString(),
    };
    if (r.estimated_travel_seconds !== null && r.estimated_travel_seconds !== undefined) {
      dto.estimatedTravelSeconds = Number(r.estimated_travel_seconds);
    }
    return dto;
  }
}
