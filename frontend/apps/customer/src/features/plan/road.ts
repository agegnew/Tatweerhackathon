// Road geometry for drawing a planned route. The planner (backend) decides the stops, order and times; this only
// asks a public OSRM router for the road line between public stop coordinates, so the map shows real roads.
// A visitor's own location is sent rounded to about 100 m, so the drive in follows real roads.
// The OSRM demo server is for light use; production should point at Liwa's own router or a licensed one.

const OSRM = 'https://router.project-osrm.org/route/v1/driving';

export interface Road {
  line: [number, number][];
  /** Road distance in metres, when the router answered. */
  meters?: number;
  /** The first leg alone (start to the first stop), in metres. */
  firstLegMeters?: number;
}

export async function roadBetween(points: [number, number][], signal?: AbortSignal): Promise<Road> {
  if (points.length < 2) return { line: points };
  const coords = points.map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(';');
  try {
    const res = await fetch(`${OSRM}/${coords}?overview=full&geometries=geojson&steps=false`, { signal });
    if (!res.ok) throw new Error(String(res.status));
    const json = (await res.json()) as { code: string; routes?: { distance: number; legs?: { distance: number }[]; geometry: { coordinates: [number, number][] } }[] };
    const route = json.routes?.[0];
    if (json.code !== 'Ok' || !route?.geometry.coordinates.length) throw new Error(json.code);
    return { line: route.geometry.coordinates, meters: route.distance, firstLegMeters: route.legs?.[0]?.distance };
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return { line: points };
  }
}
