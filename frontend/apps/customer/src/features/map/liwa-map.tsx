'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { useLocale, type Locale } from '@liwa/i18n';
import { MAP_POSTER } from '@/core/photos';
import { LIWA_CENTER, liwaStyle, ROUTE_SOURCE } from './map-style';
import m from './map.module.css';

export interface MapPlace {
  id: string;
  lng: number;
  lat: number;
  title: string;
  /** Small photo shown inside the pin. */
  photo: string;
  /** Stop number on a route. */
  number?: number;
  /** Closed or filtered out: shown quieter. */
  dim?: boolean;
  /** Where a route starts: drawn as a labelled dot instead of a photo. */
  start?: boolean;
  /** The start is the visitor's own position (a live dot with a soft pulse). */
  mine?: boolean;
  /** The last stop of a route: a Finish tag under the photo. */
  finish?: boolean;
}

export interface MapPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Props {
  places: MapPlace[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Road geometry to draw, as [lng, lat]; drawn with a short animation when it changes. */
  route?: [number, number][] | null;
  /** Space taken by sheets and panels over the map, so the camera frames what is still visible. */
  padding?: MapPadding;
  interactive?: boolean;
  /** Tilted 3D view; false looks straight down. */
  tilted?: boolean;
  /** Slow drift of the camera while nothing else happens (the Plan my day question screen). */
  drift?: boolean;
  label?: string;
  className?: string;
  /** The visitor started moving the map by hand (drag or pinch), for example to lower a sheet over it. */
  onUserMove?: () => void;
}

const NO_PADDING: MapPadding = { top: 0, bottom: 0, left: 0, right: 0 };
const ROUTE_DRAW_MS = 1600;
/** Close enough to tell neighbouring stalls apart, far enough to keep the dunes in view. */
const FRAME_MAX_ZOOM = 16.4;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Words on the route pins, in the reader's language. */
const PIN_WORDS: Record<Locale, { start: string; finish: string; stop: (n: number) => string }> = {
  en: { start: 'Start', finish: 'Finish', stop: (n) => `Stop ${n}` },
  ar: { start: 'البداية', finish: 'النهاية', stop: (n) => `المحطة ${n}` },
};

/** MapLibre positions the wrapper with a transform; the button inside is free to animate. */
function pinElement(place: MapPlace, onClick: () => void, locale: Locale): { wrap: HTMLDivElement; el: HTMLButtonElement } {
  const words = PIN_WORDS[locale];
  // Built from DOM nodes, not HTML strings: names come from merchants.
  const wrap = document.createElement('div');
  wrap.className = m.pinWrap;
  const el = document.createElement('button');
  el.type = 'button';
  if (place.start) {
    el.className = m.startPin;
    el.setAttribute('aria-label', `${words.start}, ${place.title}`);
    const dot = document.createElement('span');
    dot.className = place.mine ? `${m.startDot} ${m.startDotMine}` : m.startDot;
    const label = document.createElement('span');
    label.className = m.startLabel;
    const kicker = document.createElement('span');
    kicker.className = m.startKicker;
    kicker.textContent = words.start;
    const name = document.createElement('span');
    name.textContent = place.title;
    label.append(kicker, name);
    el.append(dot, label);
    wrap.append(el);
    return { wrap, el };
  }
  el.className = m.pin;
  el.setAttribute('aria-label', place.number ? `${words.stop(place.number)}, ${place.title}` : place.title);
  const img = document.createElement('img');
  img.src = place.photo;
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  el.append(img);
  if (place.number) {
    const n = document.createElement('span');
    n.className = place.finish ? `${m.pinNumber} ${m.pinNumberFinish}` : m.pinNumber;
    n.textContent = String(place.number);
    el.append(n);
  }
  if (place.finish) {
    const tag = document.createElement('span');
    tag.className = m.finishTag;
    tag.textContent = words.finish;
    el.append(tag);
  }
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  wrap.append(el);
  return { wrap, el };
}

const BEARING = -18;

/**
 * Zoom at which the bounds fill a width x height pixel area, with the camera turned by BEARING.
 * A tilted camera foreshortens the ground, but the near half of the view also spreads wider, so the
 * height correction is gentler than cos(58°).
 */
function fitZoom(b: [[number, number], [number, number]], width: number, height: number, tilted: boolean): number {
  const lat = ((b[0][1] + b[1][1]) / 2) * (Math.PI / 180);
  const wM = Math.max(60, (b[1][0] - b[0][0]) * 111_320 * Math.cos(lat));
  const hM = Math.max(60, (b[1][1] - b[0][1]) * 110_574);
  const r = Math.abs(BEARING) * (Math.PI / 180);
  const spanW = wM * Math.cos(r) + hM * Math.sin(r);
  const spanH = (wM * Math.sin(r) + hM * Math.cos(r)) * (tilted ? 0.72 : 1);
  const metresPerPixel = Math.max(spanW / Math.max(80, width), spanH / Math.max(80, height));
  const zoom = Math.log2((156_543.03 * Math.cos(lat)) / metresPerPixel);
  return Math.max(9, Math.min(FRAME_MAX_ZOOM, zoom));
}

function boundsOf(points: [number, number][]): [[number, number], [number, number]] {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const [lng, lat] of points) {
    w = Math.min(w, lng);
    s = Math.min(s, lat);
    e = Math.max(e, lng);
    n = Math.max(n, lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}

export function LiwaMap({ places, selectedId, onSelect, route, padding = NO_PADDING, interactive = true, tilted = true, drift = false, label, className, onUserMove }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; el: HTMLButtonElement; wrap: HTMLDivElement; key: string }>());
  const { locale } = useLocale();
  const onSelectRef = useRef(onSelect);
  const onUserMoveRef = useRef(onUserMove);
  const [ready, setReady] = useState(false);
  const [painted, setPainted] = useState(false);
  const [failed, setFailed] = useState(false);
  const paddingRef = useRef(padding);
  const placesRef = useRef(places);
  const tiltedRef = useRef(tilted);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    onUserMoveRef.current = onUserMove;
  }, [onUserMove]);
  useEffect(() => {
    paddingRef.current = padding;
  }, [padding]);
  useEffect(() => {
    placesRef.current = places;
  }, [places]);
  useEffect(() => {
    tiltedRef.current = tilted;
  }, [tilted]);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let created: MapLibreMap | null = null;
    const placed = markers.current;
    import('maplibre-gl')
      .then((ml) => {
        if (cancelled || !container.current) return;
        // Served from this origin; see scripts/copy-map-worker.mjs.
        ml.setWorkerUrl(`/vendor/maplibre-gl-worker.mjs?v=${ml.getVersion()}`);
        created = new ml.Map({
          container: container.current,
          style: liwaStyle(),
          center: LIWA_CENTER,
          zoom: 10.4,
          pitch: tiltedRef.current ? 55 : 0,
          bearing: -18,
          maxPitch: 76,
          interactive,
          // Added below at the top right, clear of sheets and the tab bar.
          attributionControl: false,
          cooperativeGestures: false,
          fadeDuration: 200,
          // 3x phone screens would draw 9 pixels per CSS pixel of 3D terrain every frame; 2x looks the same and
          // draws about half as many, which keeps taps and typing responsive while the camera moves.
          pixelRatio: Math.min(2, window.devicePixelRatio || 1),
        });
        created.addControl(new ml.AttributionControl({ compact: true }), 'top-right');
        created.on('load', () => {
          if (cancelled) return;
          // Fade the poster once the first tiles have had a moment to draw, even if far tiles are still coming.
          window.setTimeout(() => !cancelled && setPainted(true), 2200);
          // Credits start folded into the (i) button; a tap opens them.
          container.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
          mapRef.current = created;
          setReady(true);
        });
        created.once('idle', () => !cancelled && setPainted(true));
        // Only gestures carry an original event; camera moves made in code do not.
        created.on('dragstart', () => onUserMoveRef.current?.());
        created.on('zoomstart', (ev) => {
          if ((ev as { originalEvent?: unknown }).originalEvent) onUserMoveRef.current?.();
        });
        // Never leave the poster up forever if a tile server is slow.
        window.setTimeout(() => !cancelled && setPainted(true), 6000);
        created.on('error', (ev) => {
          // Tile errors are expected at the edge of coverage; only a missing WebGL context is fatal.
          if (String(ev.error?.message ?? '').toLowerCase().includes('webgl')) setFailed(true);
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      placed.forEach(({ marker }) => marker.remove());
      placed.clear();
      created?.remove();
      mapRef.current = null;
    };
  }, [interactive]);

  // Follow the container's size (sheets, panels and late layout change it after the map starts).
  useEffect(() => {
    const map = mapRef.current;
    const node = container.current;
    if (!ready || !map || !node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => map.resize());
    observer.observe(node);
    return () => observer.disconnect();
  }, [ready]);

  // Keep markers in step with the places.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let cancelled = false;
    void import('maplibre-gl').then((ml) => {
      if (cancelled) return;
      const next = new Set(places.map((p) => p.id));
      markers.current.forEach((entry, id) => {
        if (!next.has(id)) {
          entry.marker.remove();
          markers.current.delete(id);
        }
      });
      places.forEach((p, i) => {
        const key = `${locale},${p.lng},${p.lat},${p.number ?? ''},${p.photo},${p.title},${p.start ? 's' : ''}${p.mine ? 'm' : ''}${p.finish ? 'f' : ''}`;
        const existing = markers.current.get(p.id);
        if (existing && existing.key === key) {
          existing.el.classList.toggle(m.pinDim, !!p.dim);
          return;
        }
        existing?.marker.remove();
        const { wrap, el } = pinElement(p, () => onSelectRef.current?.(p.id), locale);
        el.style.setProperty('--pin-delay', `${i * 70}ms`);
        el.classList.toggle(m.pinDim, !!p.dim);
        const marker = new ml.Marker({ element: wrap, anchor: p.start ? 'left' : 'bottom', offset: p.start ? [-9, 0] : [0, 0] })
          .setLngLat([p.lng, p.lat])
          .addTo(map);
        markers.current.set(p.id, { marker, el, wrap, key });
      });
    });
    return () => {
      cancelled = true;
    };
  }, [places, ready, locale]);

  // Frame the places (or the route) whenever they change and nothing is selected. The first time, the camera starts
  // there: a flight would play mostly under the poster and fetch tiles for every zoom it passes through.
  const framedOnce = useRef(false);
  const frameKey = route?.length ? `r:${route.length}:${route[0]}` : places.map((p) => p.id).join('|');
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || selectedId) return;
    const points = route?.length ? route : places.map((p) => [p.lng, p.lat] as [number, number]);
    if (!points.length) return;
    const pad = paddingRef.current;
    const bounds = boundsOf(points);
    const tilt = tiltedRef.current;
    // Centre the bounds in the part of the map that sheets leave visible, at a zoom worked out for that area
    // (fitBounds alone mis-frames a tilted camera when a sheet covers half the screen).
    const box = map.getContainer();
    const zoom = fitZoom(bounds, box.clientWidth - pad.left - pad.right - 110, box.clientHeight - pad.top - pad.bottom - 80, tilt);
    const instant = prefersReducedMotion() || !framedOnce.current;
    framedOnce.current = true;
    let cancelled = false;

    // Perspective makes a tilted frame hard to predict, so once the camera lands, measure where the points
    // really are on screen and settle them into the visible area with one short correction.
    const settle = () => {
      if (cancelled) return;
      const W = box.clientWidth;
      const H = box.clientHeight;
      const area = { left: pad.left + 44, right: W - pad.right - 44, top: pad.top + 64, bottom: H - pad.bottom - 24 };
      const px = points.map((pt) => map.project(pt));
      const xs = px.map((q) => q.x);
      const ys = px.map((q) => q.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const scale = Math.max((maxX - minX) / (area.right - area.left), (maxY - minY) / (area.bottom - area.top));
      const target = { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 };
      const middle = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
      const resize = scale > 1 || (scale < 0.5 && map.getZoom() < FRAME_MAX_ZOOM - 0.2);
      if (!resize && Math.hypot(middle.x - target.x, middle.y - target.y) < 24) return;
      const dz = resize ? -Math.log2(Math.max(scale, 0.05) / 0.85) : 0;
      map.easeTo({
        center: map.unproject([middle.x, middle.y]),
        zoom: Math.min(FRAME_MAX_ZOOM, map.getZoom() + dz),
        offset: [target.x - W / 2, target.y - H / 2],
        duration: instant ? 0 : 700,
      });
    };

    map.flyTo({
      center: [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2],
      zoom,
      bearing: -18,
      pitch: tilt ? 58 : 0,
      offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
      duration: instant ? 0 : 2400,
      curve: 1.3,
    });
    // Registered after flyTo: starting a flight ends any earlier one with its own moveend.
    if (instant) settle();
    else map.once('moveend', settle);
    return () => {
      cancelled = true;
      map.off('moveend', settle);
    };
    // frameKey stands for places/route; padding changes alone should not re-fly the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, frameKey, selectedId]);

  // Fly to the selected place.
  useEffect(() => {
    const map = mapRef.current;
    markers.current.forEach(({ el, wrap }, id) => {
      el.classList.toggle(m.pinActive, id === selectedId);
      wrap.style.zIndex = id === selectedId ? '3' : '';
    });
    if (!ready || !map || !selectedId) return;
    const place = places.find((p) => p.id === selectedId);
    if (!place) return;
    const pad = paddingRef.current;
    map.flyTo({
      center: [place.lng, place.lat],
      zoom: 16,
      pitch: tiltedRef.current ? 62 : 0,
      bearing: map.getBearing(),
      // Keep the place in the part of the map that sheets and panels leave visible.
      offset: [(pad.left - pad.right) / 2, (pad.top - pad.bottom) / 2],
      duration: prefersReducedMotion() ? 0 : 1600,
      curve: 1.2,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, ready]);

  // 3D / 2D toggle: only when the visitor switches it, so it never interrupts the first flight.
  const appliedTilt = useRef(tilted);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || appliedTilt.current === tilted) return;
    appliedTilt.current = tilted;
    const pitch = tilted ? 58 : 0;
    if (prefersReducedMotion()) map.jumpTo({ pitch });
    else map.easeTo({ pitch, duration: 900 });
  }, [tilted, ready]);

  // Draw the route: the line grows from the start to the last stop.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const source = map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined;
    if (!source) return;
    source.setData(
      route?.length
        ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route } }
        : { type: 'FeatureCollection', features: [] },
    );
    if (!route?.length) return;
    const setProgress = (p: number) => {
      const visible = Math.max(0.0001, Math.min(1, p));
      const grad = (color: string) => ['step', ['line-progress'], color, visible, 'rgba(0,0,0,0)'];
      map.setPaintProperty('route-line', 'line-gradient', grad('#ffffff') as never);
      map.setPaintProperty('route-casing', 'line-gradient', grad('rgba(20,21,23,0.38)') as never);
    };
    if (prefersReducedMotion()) {
      setProgress(1);
      return;
    }
    let frame = 0;
    // Start once the camera has mostly arrived, so the eye follows the line.
    const startAt = performance.now() + 900;
    const tick = (now: number) => {
      const t = Math.max(0, (now - startAt) / ROUTE_DRAW_MS);
      const eased = 1 - Math.pow(1 - Math.min(1, t), 3);
      setProgress(eased);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    setProgress(0);
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [route, ready]);

  // Slow drift around the oasis while the visitor writes their plan.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !drift || prefersReducedMotion()) return;
    let stopped = false;
    let spinning = false;
    const pts = placesRef.current;
    const around: [number, number] | undefined = pts.length
      ? [pts.reduce((a, p) => a + p.lng, 0) / pts.length, pts.reduce((a, p) => a + p.lat, 0) / pts.length]
      : undefined;
    const spin = () => {
      if (stopped) return;
      spinning = true;
      map.easeTo({ bearing: map.getBearing() + 40, duration: 30000, easing: (t) => t, around });
    };
    const onEnd = () => !stopped && spin();
    const stop = () => {
      stopped = true;
      map.off('moveend', onEnd);
    };
    const kick = window.setTimeout(spin, 3800);
    map.on('moveend', onEnd);
    map.once('mousedown', stop);
    map.once('touchstart', stop);
    map.once('wheel', stop);
    return () => {
      window.clearTimeout(kick);
      stop();
      // Only end the spin itself: stopping earlier would cut the opening flight short.
      if (spinning && mapRef.current === map) map.stop();
    };
  }, [drift, ready]);

  return (
    <div className={`${m.frame} ${className ?? ''}`}>
      <div ref={container} className={m.map} role="region" aria-label={label ?? 'Map of Liwa'} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a plain poster under the WebGL canvas, not content */}
      <img src={MAP_POSTER} alt="" className={`${m.poster} ${painted && !failed ? m.posterGone : ''}`} aria-hidden="true" />
      {failed && <p className={m.fallbackNote}>The 3D map needs WebGL. The list still shows every place.</p>}
    </div>
  );
}
