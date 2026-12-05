import { GeoPoint, isValidPoint } from './geo';
import { MapProvider, MapProviderUnavailableError, TravelEstimate, TravelLeg, TravelMode } from './map-provider';
import { roundUpToMinute } from './straight-line.map-provider';

export type FetchLike = (url: string, init: { signal: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface MapboxOptions {
  timeoutMs: number;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

/** Mapbox Directions API limit per request. */
const MAX_WAYPOINTS = 25;

/**
 * Optional Mapbox Directions adapter (MAP_PROVIDER=mapbox + MAPBOX_TOKEN). Times out quickly and throws
 * MapProviderUnavailableError on any failure, so callers fall back honestly. The token is sent only in the
 * request URL to Mapbox and never logged or included in errors. Pricing, caching terms and credentials are
 * deployment decisions (09-SYSTEM-ARCHITECTURE §2); this adapter does not cache responses.
 */
export class MapboxMapProvider extends MapProvider {
  readonly name = 'mapbox';
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(
    private readonly token: string,
    private readonly opts: MapboxOptions,
  ) {
    super();
    this.baseUrl = (opts.baseUrl ?? 'https://api.mapbox.com').replace(/\/+$/, '');
    this.fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  async estimateLegs(waypoints: GeoPoint[], mode: TravelMode): Promise<TravelEstimate> {
    if (waypoints.length < 2) return { legs: [], provider: this.name, basis: 'PROVIDER_ESTIMATE' };
    if (waypoints.length > MAX_WAYPOINTS) throw new MapProviderUnavailableError('TOO_MANY_WAYPOINTS');
    if (!waypoints.every(isValidPoint)) throw new MapProviderUnavailableError('BAD_RESPONSE', 'Invalid waypoint');
    const profile = mode === 'WALKING' ? 'walking' : 'driving';
    const coords = waypoints.map((p) => `${p.longitude.toFixed(6)},${p.latitude.toFixed(6)}`).join(';');
    const url =
      `${this.baseUrl}/directions/v5/mapbox/${profile}/${coords}` +
      `?overview=false&steps=false&alternatives=false&access_token=${encodeURIComponent(this.token)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (res.status === 401 || res.status === 403) throw new MapProviderUnavailableError('INVALID_CREDENTIALS');
      if (!res.ok) throw new MapProviderUnavailableError('HTTP_ERROR', `Map provider returned HTTP ${res.status}`);
      const body = (await res.json()) as { code?: unknown; routes?: Array<{ legs?: Array<{ distance?: unknown; duration?: unknown }> }> };
      const legs = body?.routes?.[0]?.legs;
      if (body?.code !== 'Ok' || !Array.isArray(legs) || legs.length !== waypoints.length - 1) {
        throw new MapProviderUnavailableError('BAD_RESPONSE');
      }
      const parsed: TravelLeg[] = legs.map((l) => {
        const distance = Number(l.distance);
        const duration = Number(l.duration);
        if (!Number.isFinite(distance) || !Number.isFinite(duration) || distance < 0 || duration < 0) {
          throw new MapProviderUnavailableError('BAD_RESPONSE');
        }
        return { distanceMeters: Math.round(distance), durationSeconds: roundUpToMinute(duration) };
      });
      return { legs: parsed, provider: this.name, basis: 'PROVIDER_ESTIMATE' };
    } catch (err) {
      if (err instanceof MapProviderUnavailableError) throw err;
      if (controller.signal.aborted) throw new MapProviderUnavailableError('TIMEOUT');
      throw new MapProviderUnavailableError('NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }
}
