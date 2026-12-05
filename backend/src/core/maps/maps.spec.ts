import { haversineMeters, isValidPoint } from './geo';
import { MapProvider, MapProviderUnavailableError, TravelEstimate } from './map-provider';
import { FetchLike, MapboxMapProvider } from './mapbox.map-provider';
import { STRAIGHT_LINE_ASSUMPTIONS, StraightLineMapProvider } from './straight-line.map-provider';
import { TravelEstimator } from './travel-estimator';

// Synthetic Liwa-area points (demo fixtures use ~23.11 N, 53.78 E).
const FESTIVAL = { latitude: 23.11, longitude: 53.78 };
const STALL = { latitude: 23.116, longitude: 53.789 };
const MEZAIRAA = { latitude: 23.143, longitude: 53.788 };

function fakeFetch(handler: () => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const fn: FetchLike = async (url) => {
    urls.push(url);
    return handler();
  };
  return Object.assign(fn, { urls });
}

describe('geo', () => {
  it('computes great-circle distances deterministically', () => {
    expect(haversineMeters(FESTIVAL, FESTIVAL)).toBe(0);
    const d = haversineMeters(FESTIVAL, MEZAIRAA);
    expect(d).toBeGreaterThan(3600);
    expect(d).toBeLessThan(3800);
    expect(haversineMeters(FESTIVAL, MEZAIRAA)).toBe(haversineMeters(MEZAIRAA, FESTIVAL));
  });

  it('validates coordinates', () => {
    expect(isValidPoint(FESTIVAL)).toBe(true);
    expect(isValidPoint({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isValidPoint({ latitude: 0, longitude: -181 })).toBe(false);
    expect(isValidPoint({ latitude: Number.NaN, longitude: 0 })).toBe(false);
  });
});

describe('StraightLineMapProvider', () => {
  it('labels its output as a straight-line estimate with explicit assumptions and whole minutes', async () => {
    const p = new StraightLineMapProvider();
    const est = await p.estimateLegs([FESTIVAL, STALL, MEZAIRAA], 'DRIVING');
    expect(est.basis).toBe('STRAIGHT_LINE_ESTIMATE');
    expect(est.assumedSpeedKmh).toBe(STRAIGHT_LINE_ASSUMPTIONS.DRIVING.speedKmh);
    expect(est.detourFactor).toBe(STRAIGHT_LINE_ASSUMPTIONS.DRIVING.detourFactor);
    expect(est.legs).toHaveLength(2);
    for (const leg of est.legs) expect(leg.durationSeconds % 60).toBe(0);
    // ~3.7 km × 1.3 at 40 km/h ≈ 7.2 min → 8 min.
    const leg = p.leg(FESTIVAL, MEZAIRAA, 'DRIVING');
    expect(leg.durationSeconds).toBe(480);
    expect(p.leg(FESTIVAL, MEZAIRAA, 'WALKING').durationSeconds).toBeGreaterThan(leg.durationSeconds * 5);
  });
});

describe('MapboxMapProvider', () => {
  const ok = (legs: Array<{ distance: number; duration: number }>) => async () => ({
    ok: true,
    status: 200,
    json: async () => ({ code: 'Ok', routes: [{ legs }] }),
  });

  it('parses legs from the Directions API and rounds durations up to minutes', async () => {
    const fetchImpl = fakeFetch(ok([{ distance: 1234.4, duration: 301 }, { distance: 3000, duration: 240 }]));
    const p = new MapboxMapProvider('pk.test-token', { timeoutMs: 500, fetchImpl, baseUrl: 'https://maps.example.test/' });
    const est = await p.estimateLegs([FESTIVAL, STALL, MEZAIRAA], 'WALKING');
    expect(est).toEqual({
      legs: [
        { distanceMeters: 1234, durationSeconds: 360 },
        { distanceMeters: 3000, durationSeconds: 240 },
      ],
      provider: 'mapbox',
      basis: 'PROVIDER_ESTIMATE',
    });
    expect(fetchImpl.urls[0]).toContain('https://maps.example.test/directions/v5/mapbox/walking/53.780000,23.110000;53.789000,23.116000;');
  });

  it('reports invalid credentials without leaking the token', async () => {
    const p = new MapboxMapProvider('pk.secret-token', {
      timeoutMs: 500,
      fetchImpl: fakeFetch(async () => ({ ok: false, status: 401, json: async () => ({}) })),
    });
    const err = await p.estimateLegs([FESTIVAL, STALL], 'DRIVING').catch((e) => e);
    expect(err).toBeInstanceOf(MapProviderUnavailableError);
    expect(err.reason).toBe('INVALID_CREDENTIALS');
    expect(String(err.message)).not.toContain('secret');
  });

  it('times out quickly when the service hangs', async () => {
    const hanging: FetchLike = (_url, init) =>
      new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    const p = new MapboxMapProvider('pk.t', { timeoutMs: 50, fetchImpl: hanging });
    const started = Date.now();
    const err = await p.estimateLegs([FESTIVAL, STALL], 'DRIVING').catch((e) => e);
    expect(err.reason).toBe('TIMEOUT');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('rejects malformed responses, HTTP errors, network errors and oversized requests', async () => {
    const malformed = new MapboxMapProvider('t', { timeoutMs: 500, fetchImpl: fakeFetch(ok([{ distance: -1, duration: 5 }])) });
    expect((await malformed.estimateLegs([FESTIVAL, STALL], 'DRIVING').catch((e) => e)).reason).toBe('BAD_RESPONSE');
    const wrongCount = new MapboxMapProvider('t', { timeoutMs: 500, fetchImpl: fakeFetch(ok([])) });
    expect((await wrongCount.estimateLegs([FESTIVAL, STALL], 'DRIVING').catch((e) => e)).reason).toBe('BAD_RESPONSE');
    const http = new MapboxMapProvider('t', { timeoutMs: 500, fetchImpl: fakeFetch(async () => ({ ok: false, status: 503, json: async () => ({}) })) });
    expect((await http.estimateLegs([FESTIVAL, STALL], 'DRIVING').catch((e) => e)).reason).toBe('HTTP_ERROR');
    const network = new MapboxMapProvider('t', {
      timeoutMs: 500,
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    expect((await network.estimateLegs([FESTIVAL, STALL], 'DRIVING').catch((e) => e)).reason).toBe('NETWORK_ERROR');
    const many = Array.from({ length: 26 }, () => FESTIVAL);
    expect((await network.estimateLegs(many, 'DRIVING').catch((e) => e)).reason).toBe('TOO_MANY_WAYPOINTS');
  });
});

describe('TravelEstimator', () => {
  class StubProvider extends MapProvider {
    readonly name = 'stub';
    constructor(private readonly impl: () => Promise<TravelEstimate>) {
      super();
    }
    estimateLegs() {
      return this.impl();
    }
  }

  it('returns the configured straight-line estimate as AVAILABLE', async () => {
    const est = await new TravelEstimator(new StraightLineMapProvider()).estimateLegs([FESTIVAL, STALL], 'DRIVING');
    expect(est.status).toBe('AVAILABLE');
    expect(est.basis).toBe('STRAIGHT_LINE_ESTIMATE');
  });

  it('passes provider estimates through as AVAILABLE', async () => {
    const provider = new StubProvider(async () => ({ legs: [{ distanceMeters: 10, durationSeconds: 60 }], provider: 'stub', basis: 'PROVIDER_ESTIMATE' }));
    const est = await new TravelEstimator(provider).estimateLegs([FESTIVAL, STALL], 'DRIVING');
    expect(est).toMatchObject({ status: 'AVAILABLE', basis: 'PROVIDER_ESTIMATE', legs: [{ durationSeconds: 60 }] });
  });

  it('falls back honestly when the provider fails', async () => {
    const provider = new StubProvider(async () => {
      throw new MapProviderUnavailableError('INVALID_CREDENTIALS');
    });
    const est = await new TravelEstimator(provider).estimateLegs([FESTIVAL, STALL], 'DRIVING');
    expect(est).toMatchObject({ status: 'UNAVAILABLE', failureReason: 'INVALID_CREDENTIALS', basis: 'STRAIGHT_LINE_ESTIMATE' });
    expect(est.legs).toHaveLength(1);
  });

  it('enforces its own deadline even if an adapter ignores timeouts', async () => {
    const provider = new StubProvider(() => new Promise<TravelEstimate>(() => undefined));
    const started = Date.now();
    const est = await new TravelEstimator(provider, 100).estimateLegs([FESTIVAL, STALL], 'DRIVING');
    expect(est).toMatchObject({ status: 'UNAVAILABLE', failureReason: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('treats a leg-count mismatch as a provider failure', async () => {
    const provider = new StubProvider(async () => ({ legs: [], provider: 'stub', basis: 'PROVIDER_ESTIMATE' }));
    const est = await new TravelEstimator(provider).estimateLegs([FESTIVAL, STALL, MEZAIRAA], 'DRIVING');
    expect(est).toMatchObject({ status: 'UNAVAILABLE', failureReason: 'BAD_RESPONSE' });
    expect(est.legs).toHaveLength(2);
  });
});
