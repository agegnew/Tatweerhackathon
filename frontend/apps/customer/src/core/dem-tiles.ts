// Elevation tiles for the 3D map, served from this origin (src/app/map-tiles/dem/[z]/[x]/[y]/route.ts).
//
// Why: the public tiles (AWS Terrain Tiles, Terrarium encoding) live in one US bucket that answers over HTTP/1.1 with
// no Cache-Control. From the UAE each phone opened a separate TLS connection (about 0.6 s) and fetched dozens of tiles
// six at a time, 1 s or more each, which held the map back for seconds. From here they ride the page's own HTTP/2
// connection, repeat visits come from the browser cache, and the server keeps the Liwa tiles it has already fetched.

/** In Liwa the source data is 30 m SRTM: zoom 12 (about 35 m a pixel) already carries all of it; deeper tiles only upscale. */
export const DEM_MAX_ZOOM = 12;

export const DEM_UPSTREAM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

/** The area the app shows (the UAE's Western Region and its horizon), in degrees. Other tiles go straight to the source. */
const AREA = { west: 51, east: 56.5, south: 22, north: 25.5 };
/** Below this zoom a tile covers half a country: always served from here. */
const ALWAYS_BELOW_ZOOM = 7;

export type DemTarget = { kind: 'serve'; upstream: string; key: string } | { kind: 'redirect'; upstream: string } | { kind: 'invalid' };

function tileLng(x: number, z: number): number {
  return (x / 2 ** z) * 360 - 180;
}

function tileLat(y: number, z: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
}

/** What to do with a request for tile z/x/y (path segments as given). */
export function demTarget(zs: string, xs: string, ys: string): DemTarget {
  if (![zs, xs, ys].every((v) => /^\d{1,7}$/.test(v))) return { kind: 'invalid' };
  const z = Number(zs);
  const x = Number(xs);
  const y = Number(ys);
  if (z > DEM_MAX_ZOOM || x >= 2 ** z || y >= 2 ** z) return { kind: 'invalid' };
  const upstream = `${DEM_UPSTREAM}/${z}/${x}/${y}.png`;
  const inside =
    z < ALWAYS_BELOW_ZOOM ||
    (tileLng(x, z) < AREA.east && tileLng(x + 1, z) > AREA.west && tileLat(y + 1, z) < AREA.north && tileLat(y, z) > AREA.south);
  return inside ? { kind: 'serve', upstream, key: `${z}/${x}/${y}` } : { kind: 'redirect', upstream };
}

/** Least-recently-used tiles kept in memory: the Liwa area at every zoom up to 12 is about 900 tiles, 30 MB. */
const BUDGET_BYTES = 32 * 1024 * 1024;
const kept = new Map<string, ArrayBuffer>();
let keptBytes = 0;
/** One upstream fetch per tile, however many requests ask for it at once (the terrain and the hillshade both do). */
const inFlight = new Map<string, Promise<ArrayBuffer | null>>();

function remember(key: string, tile: ArrayBuffer) {
  kept.set(key, tile);
  keptBytes += tile.byteLength;
  for (const [old, bytes] of kept) {
    if (keptBytes <= BUDGET_BYTES) break;
    kept.delete(old);
    keptBytes -= bytes.byteLength;
  }
}

/** The tile's bytes (null when the source has none or fails), and whether they came from memory. */
export async function demTile(key: string, upstream: string): Promise<{ tile: ArrayBuffer | null; hit: boolean }> {
  const cached = kept.get(key);
  if (cached) {
    // Most recently used last.
    kept.delete(key);
    kept.set(key, cached);
    return { tile: cached, hit: true };
  }
  let pending = inFlight.get(key);
  if (!pending) {
    pending = fetch(upstream, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
      .then(async (res) => {
        if (!res.ok) return null;
        const tile = await res.arrayBuffer();
        remember(key, tile);
        return tile;
      })
      .catch(() => null)
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return { tile: await pending, hit: false };
}
