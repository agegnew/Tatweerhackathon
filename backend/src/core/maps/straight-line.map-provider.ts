import { GeoPoint, haversineMeters } from './geo';
import { MapProvider, TravelEstimate, TravelLeg, TravelMode } from './map-provider';

export interface StraightLineAssumption {
  /** Average door-to-door speed applied to the detoured distance. */
  speedKmh: number;
  /** Multiplier from great-circle distance to an assumed road/path distance. */
  detourFactor: number;
}

/**
 * Explicit, conservative assumptions for the deterministic estimator (D-IMPL-06). Liwa roads between
 * farms, stalls and the festival grounds are not straight; the detour factor and moderate average
 * speed keep estimates on the cautious side. They are always reported with the estimate.
 */
export const STRAIGHT_LINE_ASSUMPTIONS: Record<TravelMode, StraightLineAssumption> = {
  DRIVING: { speedKmh: 40, detourFactor: 1.3 },
  WALKING: { speedKmh: 4.5, detourFactor: 1.2 },
};

/** Durations are rounded up to whole minutes so no estimate looks more precise than it is. */
export function roundUpToMinute(seconds: number): number {
  return Math.ceil(Math.max(0, seconds) / 60) * 60;
}

/**
 * Deterministic straight-line (haversine) estimator. Needs no network and cannot fail, so it is both
 * the default adapter and the fallback when an external provider times out. Its output is labeled
 * `STRAIGHT_LINE_ESTIMATE` with the assumed speed and detour factor.
 */
export class StraightLineMapProvider extends MapProvider {
  readonly name = 'straight-line';

  constructor(private readonly assumptions: Record<TravelMode, StraightLineAssumption> = STRAIGHT_LINE_ASSUMPTIONS) {
    super();
  }

  assumptionFor(mode: TravelMode): StraightLineAssumption {
    return this.assumptions[mode];
  }

  leg(from: GeoPoint, to: GeoPoint, mode: TravelMode): TravelLeg {
    const a = this.assumptions[mode];
    const distanceMeters = Math.round(haversineMeters(from, to) * a.detourFactor);
    const metersPerSecond = (a.speedKmh * 1000) / 3600;
    return { distanceMeters, durationSeconds: roundUpToMinute(distanceMeters / metersPerSecond) };
  }

  async estimateLegs(waypoints: GeoPoint[], mode: TravelMode): Promise<TravelEstimate> {
    return this.estimateLegsSync(waypoints, mode);
  }

  estimateLegsSync(waypoints: GeoPoint[], mode: TravelMode): TravelEstimate {
    const legs: TravelLeg[] = [];
    for (let i = 1; i < waypoints.length; i++) legs.push(this.leg(waypoints[i - 1], waypoints[i], mode));
    const a = this.assumptions[mode];
    return { legs, provider: this.name, basis: 'STRAIGHT_LINE_ESTIMATE', assumedSpeedKmh: a.speedKmh, detourFactor: a.detourFactor };
  }
}
