import { GeoPoint } from './geo';

export type TravelMode = 'DRIVING' | 'WALKING';

/** One leg between consecutive waypoints. Durations are estimates, never navigation guarantees. */
export interface TravelLeg {
  distanceMeters: number;
  durationSeconds: number;
}

/**
 * Result of a travel estimate. `basis` says where the numbers come from so callers can label them
 * honestly: a straight-line estimate carries its explicit assumptions (speed, detour factor).
 */
export interface TravelEstimate {
  /** legs[i] goes from waypoints[i] to waypoints[i + 1]. */
  legs: TravelLeg[];
  provider: string;
  basis: 'STRAIGHT_LINE_ESTIMATE' | 'PROVIDER_ESTIMATE';
  /** Present for straight-line estimates. */
  assumedSpeedKmh?: number;
  detourFactor?: number;
}

export type MapProviderFailure = 'TIMEOUT' | 'INVALID_CREDENTIALS' | 'HTTP_ERROR' | 'NETWORK_ERROR' | 'BAD_RESPONSE' | 'TOO_MANY_WAYPOINTS';

/** Thrown by adapters when the external service cannot give an estimate. Never carries credentials. */
export class MapProviderUnavailableError extends Error {
  constructor(
    readonly reason: MapProviderFailure,
    message = `Map provider unavailable: ${reason}`,
  ) {
    super(message);
    this.name = 'MapProviderUnavailableError';
  }
}

/**
 * MapProvider port (09-SYSTEM-ARCHITECTURE §5): estimate route legs and travel times.
 * Failure behavior: callers show a map/list with an explicitly unavailable travel estimate; they never
 * invent navigation. Adapters must time out quickly and throw MapProviderUnavailableError.
 */
export abstract class MapProvider {
  abstract readonly name: string;
  abstract estimateLegs(waypoints: GeoPoint[], mode: TravelMode): Promise<TravelEstimate>;
}
