'use client';

// The night map of the live wall. Every shop is a quiet photo on the ground; a shop that sold today keeps a light. For a
// new sale a gold arc flies to the shop, then the shop flares with its name. The arc is drawn in SVG over the map and
// follows map.project() on every frame, so it stays on the shop while the camera drifts.
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { nightStyle } from '@/features/map';
import { ARC_MS } from './queue';
import s from './wall.module.css';

export interface WallShop {
  id: string;
  lng: number;
  lat: number;
  name: string;
  photo: string;
  /** Sold something today. */
  lit: boolean;
}

export interface WallPlay {
  /** The sale: a new id plays again, also for the same shop. */
  id: string;
  shopId: string;
  lng: number;
  lat: number;
  /** The light comes from far away instead of from the code on this screen. */
  fromAfar: boolean;
  detail: string;
}

interface Props {
  shops: readonly WallShop[];
  play: WallPlay | null;
  /** Where the light of a sale starts: the QR card. */
  origin: RefObject<HTMLElement | null>;
  onLand: (saleId: string) => void;
  onReady: () => void;
  label: string;
}

const PITCH = 62;
const BEARING = -28;
/** Degrees the camera sways to each side, and how long one sway takes. */
const SWAY = 9;
const SWAY_MS = 45_000;
const TRAVEL_MS = 1500;
/** Share of the screen under the numbers and the list, so shops stay in the free part. */
const PANEL_SHARE = 0.3;
const PIN_HEIGHT = 40;
const FAR_ZOOM_OUT = 0.4;
const MAX_FAR_VIEWS = 4;
/** Longest wait for one view while the wall opens; then it goes on with what has loaded. */
const VIEW_MS = 4000;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** Most shops stand together; the middle one keeps a far-away camp from pulling the view into empty desert. */
function homeView(shops: readonly WallShop[], rtl: boolean) {
  const panel = window.innerWidth >= 900 ? Math.round(window.innerWidth * PANEL_SHARE) : 0;
  return {
    center: [middle(shops.map((x) => x.lng)), middle(shops.map((x) => x.lat))] as [number, number],
    zoom: 14.05 + Math.log2(Math.max(700, window.innerWidth) / 1472),
    pitch: PITCH,
    bearing: BEARING,
    padding: { top: 0, bottom: 0, left: rtl ? 0 : panel, right: rtl ? panel : 0 },
  };
}

/** Views of shops too far from home to be loaded already, one per neighbourhood. */
function farViews(shops: readonly WallShop[], rtl: boolean) {
  const home = homeView(shops, rtl);
  const apart = (a: readonly number[], b: readonly number[], degrees: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) > degrees;
  const stops: [number, number][] = [];
  for (const shop of shops) {
    const at: [number, number] = [shop.lng, shop.lat];
    if (apart(at, home.center, 0.03) && stops.every((x) => apart(at, x, 0.015))) stops.push(at);
  }
  return stops.slice(0, MAX_FAR_VIEWS).map((center) => ({ ...home, center, zoom: home.zoom - FAR_ZOOM_OUT }));
}

function shopElement(shop: WallShop): HTMLDivElement {
  const root = document.createElement('div');
  root.className = s.shop;
  for (const name of [s.glow, s.ring, s.ring, s.ring]) {
    const light = document.createElement('span');
    light.className = name;
    root.append(light);
  }
  const img = document.createElement('img');
  img.src = shop.photo;
  img.alt = '';
  const label = document.createElement('span');
  label.className = s.shopLabel;
  const name = document.createElement('b');
  const detail = document.createElement('small');
  label.append(name, detail);
  root.append(img, label);
  return root;
}

export function WallMap({ shops, play, origin, onLand, onReady, label }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; el: HTMLDivElement }>());
  const latest = useRef({ shops, onLand, onReady });
  const [ready, setReady] = useState(false);
  const placed = shops.length > 0;

  useEffect(() => {
    latest.current = { shops, onLand, onReady };
  });

  useEffect(() => {
    if (!placed) return;
    let cancelled = false;
    let map: MapLibreMap | null = null;
    const pins = markers.current;
    const show = () => {
      if (cancelled || !map || mapRef.current) return;
      mapRef.current = map;
      setReady(true);
      latest.current.onReady();
    };
    // Without WebGL the numbers and the list still work, on a dark screen.
    void import('maplibre-gl')
      .then((ml) => {
        if (cancelled || !container.current) return;
        ml.setWorkerUrl(`/vendor/maplibre-gl-worker.mjs?v=${ml.getVersion()}`);
        map = new ml.Map({
          container: container.current,
          style: nightStyle(),
          ...homeView(latest.current.shops, document.documentElement.dir === 'rtl'),
          maxPitch: 80,
          interactive: false,
          attributionControl: false,
          fadeDuration: 0,
          pixelRatio: Math.min(1.5, window.devicePixelRatio || 1),
        });
        // Before it shows, the camera visits the far shops once: their tiles are then at hand, and a sale there does not
        // fly into an empty screen on a slow connection.
        const settled = () =>
          new Promise<void>((done) => {
            const timer = window.setTimeout(done, VIEW_MS);
            map!.once('idle', () => {
              window.clearTimeout(timer);
              done();
            });
          });
        map.once('load', async () => {
          const rtl = document.documentElement.dir === 'rtl';
          for (const view of [...farViews(latest.current.shops, rtl), homeView(latest.current.shops, rtl)]) {
            if (cancelled) return;
            map!.jumpTo(view);
            await settled();
          }
          show();
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      pins.forEach(({ marker }) => marker.remove());
      pins.clear();
      map?.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [placed]);

  // The shops.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let cancelled = false;
    void import('maplibre-gl').then((ml) => {
      if (cancelled) return;
      for (const shop of shops) {
        let pin = markers.current.get(shop.id);
        if (!pin) {
          const el = shopElement(shop);
          pin = { el, marker: new ml.Marker({ element: el, anchor: 'bottom', opacityWhenCovered: '1' }).setLngLat([shop.lng, shop.lat]).addTo(map) };
          markers.current.set(shop.id, pin);
        }
        pin.el.toggleAttribute('data-lit', shop.lit);
        pin.el.querySelector('b')!.textContent = shop.name;
      }
    });
    return () => {
      cancelled = true;
    };
  }, [shops, ready]);

  // Between sales the camera sways slowly around home.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || play) return;
    const home = homeView(latest.current.shops, document.documentElement.dir === 'rtl');
    if (reducedMotion()) {
      map.jumpTo(home);
      return;
    }
    let cancelled = false;
    let side = 1;
    const sway = () => {
      if (cancelled) return;
      side = -side;
      map.easeTo({ ...home, bearing: BEARING + side * SWAY, duration: SWAY_MS, easing: (t) => (1 - Math.cos(Math.PI * t)) / 2, essential: true });
      map.once('moveend', sway);
    };
    const here = map.getCenter();
    if (Math.hypot(here.lng - home.center[0], here.lat - home.center[1]) > 0.004) {
      map.flyTo({ ...home, duration: TRAVEL_MS * 1.4, essential: true });
      map.once('moveend', sway);
    } else sway();
    const onResize = () => map.jumpTo(homeView(latest.current.shops, document.documentElement.dir === 'rtl'));
    window.addEventListener('resize', onResize);
    return () => {
      cancelled = true;
      window.removeEventListener('resize', onResize);
      map.stop();
    };
  }, [ready, play]);

  // One sale: the light flies, lands, and the shop flares.
  useEffect(() => {
    if (!play) return;
    const map = mapRef.current;
    const svg = overlay.current;
    const land = () => latest.current.onLand(play.id);
    if (!ready || !map || !svg) {
      land();
      return;
    }
    const pin = markers.current.get(play.shopId);
    if (pin) pin.el.querySelector('small')!.textContent = play.detail;
    const still = reducedMotion();
    const at = map.project([play.lng, play.lat]);
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const rtl = document.documentElement.dir === 'rtl';
    const free = { from: rtl ? w * 0.08 : w * (PANEL_SHARE + 0.04), to: rtl ? w * (1 - PANEL_SHARE - 0.04) : w * 0.92 };
    if (at.x < free.from || at.x > free.to || at.y < h * 0.2 || at.y > h * 0.85) {
      const { zoom, padding } = homeView(latest.current.shops, rtl);
      map.flyTo({ center: [play.lng, play.lat], zoom: zoom - FAR_ZOOM_OUT, pitch: PITCH, bearing: BEARING, padding, duration: still ? 0 : TRAVEL_MS, curve: 1.2, essential: true });
    }
    const paths = [...svg.querySelectorAll('path')];
    const spark = svg.querySelector('circle')!;
    let frame = 0;
    let landed = false;
    const started = performance.now();
    const draw = (now: number) => {
      const t = still ? 1 : Math.min(1, (now - started) / ARC_MS);
      const p = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const box = origin.current?.getBoundingClientRect();
      const a = play.fromAfar || !box?.width ? { x: w * (rtl ? 0.2 : 0.8), y: -20 } : { x: box.left + box.width / 2, y: box.top };
      const b = map.project([play.lng, play.lat]);
      const end = { x: b.x, y: b.y - PIN_HEIGHT };
      const bend = { x: (a.x + end.x) / 2, y: Math.min(a.y, end.y) - h * 0.2 };
      const d = `M${a.x} ${a.y}Q${bend.x} ${bend.y} ${end.x} ${end.y}`;
      // The tail follows the head off the screen, so the line does not stay.
      const gone = still ? 0 : Math.min(1, Math.max(0, (now - started - ARC_MS) / 700));
      for (const path of paths) {
        path.setAttribute('d', d);
        path.setAttribute('stroke-dasharray', `${Math.max(0, p - gone)} 1`);
        path.setAttribute('stroke-dashoffset', String(-gone));
      }
      const head = paths[0].getPointAtLength(paths[0].getTotalLength() * p);
      spark.setAttribute('cx', String(head.x));
      spark.setAttribute('cy', String(head.y));
      svg.style.opacity = gone >= 1 ? '0' : '1';
      spark.style.opacity = p < 1 ? '1' : '0';
      if (t >= 1 && !landed) {
        landed = true;
        pin?.el.setAttribute('data-now', '');
        land();
      }
      if (gone < 1 && !(still && landed)) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      svg.style.opacity = '0';
      pin?.el.removeAttribute('data-now');
    };
  }, [play, ready, origin]);

  return (
    <div className={s.map} data-ready={ready || undefined}>
      <div ref={container} className={s.canvas} role="img" aria-label={label} />
      <div className={s.shade} />
      <svg ref={overlay} className={s.arc} aria-hidden="true">
        <path pathLength={1} className={s.arcGlow} />
        <path pathLength={1} className={s.arcLine} />
        <circle r={7} className={s.spark} />
      </svg>
    </div>
  );
}
