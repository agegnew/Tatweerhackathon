'use client';

// A camera flight over Liwa, shared by the maker page (the UAE down to one shop) and My Liwa story (shop to shop).
// The caller says where the camera goes; this component loads the map, waits until there is something to see, plays the
// legs one after another and says when it is done. With reduced motion it shows the last view at once, and if the map
// cannot run it is done straight away, so the page behind it never waits for a picture.
import 'maplibre-gl/dist/maplibre-gl.css';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { MAP_POSTER } from '@/core/photos';
import type { MapPadding, MapPlace } from './liwa-map';
import { liwaStyle, ROUTE_SOURCE } from './map-style';
import m from './map.module.css';

export interface FlightCamera {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  /** Part of the screen covered by a sheet at this point, so the place stays in the part that is visible. */
  padding?: MapPadding;
}

export interface FlightLeg extends FlightCamera {
  /** Milliseconds for this leg. */
  duration: number;
  /** Milliseconds to stay before the next leg. */
  hold?: number;
  /** One level of satellite picture near and far. Wide views need it: the far pictures have another colour, with a hard edge. */
  even?: boolean;
  /** How much of `line` is drawn when the camera arrives, 0 to 1. It grows on the way there. */
  line?: number;
}

export interface FlightMapProps {
  /** Where the camera waits before the flight. */
  from: FlightCamera;
  /** Read once, when the flight starts. */
  legs: readonly FlightLeg[];
  places: readonly MapPlace[];
  /** The way between the places, as [lng, lat]. It is drawn behind the camera as each leg's `line` says. */
  line?: readonly [number, number][];
  /** Start flying (once the map is ready). Setting it back to false jumps to the last view. */
  playing: boolean;
  /** The camera arrived at leg `index`. */
  onLeg?: (index: number) => void;
  onDone?: () => void;
  /** Keep turning slowly around the last view. */
  drift?: boolean;
  label: string;
  className?: string;
}

/** Longest wait for the first picture on a slow connection; then the flight starts over what has loaded. */
const FIRST_PICTURE_MS = 3500;
/** A map that has not even loaded its style by now is not coming: go on without it. */
const GIVE_UP_MS = 8000;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const LINE_COLOR = '#ffcf66';

/** Draws the first `part` of the line. */
function drawLine(map: MapLibreMap, part: number) {
  const upTo = (color: string) => ['step', ['line-progress'], color, Math.max(0.0001, Math.min(1, part)), 'rgba(0,0,0,0)'] as never;
  map.setPaintProperty('route-line', 'line-gradient', upTo(LINE_COLOR));
  map.setPaintProperty('route-casing', 'line-gradient', upTo('rgba(43, 22, 6, 0.5)'));
}

function evenGround(map: MapLibreMap) {
  map.setSourceTileLodParams(1, 3, 'satellite');
}

/** The last view at once, without the flight. */
function showEnd(map: MapLibreMap, { center, zoom, pitch, bearing, padding, line, even }: FlightLeg) {
  if (even) evenGround(map);
  map.jumpTo({ center, zoom, pitch, bearing, padding });
  if (line !== undefined) drawLine(map, line);
}

function photoPin(place: MapPlace): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = m.pinWrap;
  const pin = document.createElement('span');
  pin.className = m.pin;
  const img = document.createElement('img');
  img.src = place.photo;
  img.alt = '';
  img.draggable = false;
  pin.append(img);
  wrap.append(pin);
  return wrap;
}

export function FlightMap({ from, legs, places, line, playing, onLeg, onDone, drift = false, label, className }: FlightMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const latest = useRef({ from, legs, onLeg, onDone });
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  const finished = useRef(false);

  useEffect(() => {
    latest.current = { from, legs, onLeg, onDone };
  });

  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | null = null;
    const timers: number[] = [];
    const show = () => {
      if (cancelled || !map) return;
      mapRef.current = map;
      setReady(true);
    };
    timers.push(window.setTimeout(() => !cancelled && !mapRef.current && setFailed(true), GIVE_UP_MS));
    import('maplibre-gl')
      .then((ml) => {
        if (cancelled || !container.current) return;
        ml.setWorkerUrl(`/vendor/maplibre-gl-worker.mjs?v=${ml.getVersion()}`);
        map = new ml.Map({
          container: container.current,
          style: liwaStyle(),
          ...latest.current.from,
          maxPitch: 76,
          interactive: false,
          attributionControl: false,
          fadeDuration: 0,
          pixelRatio: Math.min(2, window.devicePixelRatio || 1),
        });
        map.addControl(new ml.AttributionControl({ compact: true }), 'top-left');
        map.on('load', () => {
          container.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
          timers.push(window.setTimeout(show, FIRST_PICTURE_MS));
        });
        map.once('idle', show);
        map.on('error', (ev) => {
          if (String(ev.error?.message ?? '').toLowerCase().includes('webgl')) setFailed(true);
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
      map?.remove();
      mapRef.current = null;
      started.current = false;
      setReady(false);
    };
  }, []);

  useEffect(() => {
    const node = container.current;
    if (!ready || !node) return;
    const observer = new ResizeObserver(() => mapRef.current?.resize());
    observer.observe(node);
    return () => observer.disconnect();
  }, [ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let markers: Marker[] = [];
    let cancelled = false;
    void import('maplibre-gl').then((ml) => {
      if (cancelled) return;
      markers = places.map((p) => new ml.Marker({ element: photoPin(p), anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map));
    });
    return () => {
      cancelled = true;
      markers.forEach((marker) => marker.remove());
    };
  }, [places, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !line?.length) return;
    drawLine(map, 0);
    (map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined)?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: line as [number, number][] },
    });
  }, [line, ready]);

  // The flight.
  useEffect(() => {
    const finish = () => {
      if (finished.current) return;
      finished.current = true;
      latest.current.onDone?.();
    };
    if (failed) {
      if (playing) finish();
      return;
    }
    const map = mapRef.current;
    if (!ready || !map || finished.current) return;
    const route = latest.current.legs;
    const last = route[route.length - 1];
    if (!playing) {
      // Skipped on the way: go straight to the end.
      if (started.current && last) showEnd(map, last);
      return;
    }
    started.current = true;
    if (!last || reducedMotion()) {
      if (last) showEnd(map, last);
      route.forEach((_, i) => latest.current.onLeg?.(i));
      finish();
      return;
    }
    let cancelled = false;
    let timer = 0;
    const fly = (i: number) => {
      if (cancelled) return;
      const leg = route[i];
      if (!leg) return finish();
      const { duration, hold, line: part, even, ...camera } = leg;
      if (even) evenGround(map);
      const before = route[i - 1]?.line ?? 0;
      const start = map.getCenter();
      const way = Math.hypot(leg.center[0] - start.lng, leg.center[1] - start.lat);
      const follow = () => {
        const now = map.getCenter();
        const done = way > 0 ? Math.hypot(now.lng - start.lng, now.lat - start.lat) / way : 1;
        drawLine(map, before + (part! - before) * Math.min(1, done));
      };
      const growing = part !== undefined && part > before;
      if (growing) map.on('move', follow);
      const arrived = () => {
        map.off('move', follow);
        if (cancelled) return;
        if (growing) drawLine(map, part);
        latest.current.onLeg?.(i);
        timer = window.setTimeout(() => fly(i + 1), hold ?? 0);
      };
      map.flyTo({ ...camera, duration, curve: 1.3, easing: easeInOut, essential: true });
      map.once('moveend', arrived);
    };
    fly(0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      map.stop();
    };
  }, [ready, failed, playing]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !drift || reducedMotion()) return;
    map.easeTo({ bearing: map.getBearing() + 50, duration: 60_000, easing: (t) => t });
    return () => {
      if (mapRef.current === map) map.stop();
    };
  }, [drift, ready]);

  return (
    <div className={`${m.frame} ${className ?? ''}`}>
      <div ref={container} className={m.map} role="img" aria-label={label} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a plain poster under the WebGL canvas, not content */}
      <img src={MAP_POSTER} alt="" className={`${m.poster} ${ready && !failed ? m.posterGone : ''}`} aria-hidden="true" />
    </div>
  );
}
