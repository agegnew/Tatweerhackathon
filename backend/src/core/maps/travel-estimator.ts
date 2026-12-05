import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { GeoPoint } from './geo';
import { MapProvider, MapProviderFailure, MapProviderUnavailableError, TravelEstimate, TravelLeg, TravelMode } from './map-provider';
import { StraightLineMapProvider } from './straight-line.map-provider';

export const TRAVEL_ESTIMATE_DEADLINE_MS = Symbol('TRAVEL_ESTIMATE_DEADLINE_MS');
export const DEFAULT_TRAVEL_ESTIMATE_DEADLINE_MS = 2000;

/**
 * Outcome of asking the configured MapProvider for travel legs.
 * - `AVAILABLE`: the configured provider answered (for the default straight-line adapter this is an
 *   explicitly labeled estimate with its assumptions).
 * - `UNAVAILABLE`: the configured provider failed or timed out. `legs` then hold a conservative
 *   straight-line fallback that callers may use for feasibility/ordering only; they must not present
 *   those numbers as travel times (ROUTE_ESTIMATE_UNAVAILABLE semantics).
 */
export interface TravelEstimateOutcome extends TravelEstimate {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  failureReason?: MapProviderFailure;
}

/**
 * Application-facing travel estimation. Planning uses the deterministic straight-line estimator
 * (`planningLeg`), then `estimateLegs` asks the configured provider for the chosen sequence under a hard
 * deadline. Provider failure never throws to the caller: it returns an honest UNAVAILABLE outcome.
 */
@Injectable()
export class TravelEstimator {
  private readonly logger = new Logger('TravelEstimator');
  /** Own instance so a misbehaving/mocked primary provider can never affect the fallback. */
  private readonly fallback = new StraightLineMapProvider();

  constructor(
    private readonly provider: MapProvider,
    @Optional() @Inject(TRAVEL_ESTIMATE_DEADLINE_MS) private readonly deadlineMs: number = DEFAULT_TRAVEL_ESTIMATE_DEADLINE_MS,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }

  /** True when the configured provider is the local straight-line estimator (no external call needed). */
  get isStraightLine(): boolean {
    return this.provider instanceof StraightLineMapProvider;
  }

  planningAssumption(mode: TravelMode) {
    return this.fallback.assumptionFor(mode);
  }

  /** Deterministic straight-line leg used to rank and schedule candidate stops. */
  planningLeg(from: GeoPoint, to: GeoPoint, mode: TravelMode): TravelLeg {
    return this.fallback.leg(from, to, mode);
  }

  async estimateLegs(waypoints: GeoPoint[], mode: TravelMode): Promise<TravelEstimateOutcome> {
    if (this.isStraightLine) {
      return { ...(this.provider as StraightLineMapProvider).estimateLegsSync(waypoints, mode), status: 'AVAILABLE' };
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new MapProviderUnavailableError('TIMEOUT')), this.deadlineMs);
      });
      const estimate = await Promise.race([this.provider.estimateLegs(waypoints, mode), deadline]);
      if (estimate.legs.length !== Math.max(0, waypoints.length - 1)) throw new MapProviderUnavailableError('BAD_RESPONSE');
      return { ...estimate, status: 'AVAILABLE' };
    } catch (err) {
      const reason: MapProviderFailure = err instanceof MapProviderUnavailableError ? err.reason : 'NETWORK_ERROR';
      this.logger.warn(`map provider ${this.provider.name} unavailable (${reason}); using straight-line fallback`);
      return { ...this.fallback.estimateLegsSync(waypoints, mode), status: 'UNAVAILABLE', failureReason: reason };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
