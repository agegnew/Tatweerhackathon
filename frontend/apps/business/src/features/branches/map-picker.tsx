'use client';

// Pin a location (biz-core §3.7 step 4): satellite map (same imagery as the visitor map, flat and light), tap or
// drag the pin, "Use my current location", and typed coordinates under "Enter coordinates" (always available, so
// the form works even if the map cannot load). The map is never mirrored in Arabic.
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Map as MapLibreMap, Marker, StyleSpecification } from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@liwa/i18n';
import { Button, Field, Input, Notice } from '@liwa/ui';
import { IconExternal, IconPin } from '@liwa/ui/icons';
import p from '@/core/page.module.css';
import { branchesCopy } from './copy';
import b from './branches.module.css';

/** Liwa oasis (same centre as the visitor map). */
export const LIWA_CENTER: [number, number] = [53.77, 23.1];
const SATELLITE_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ATTRIBUTION = 'Imagery © Esri, Maxar, Earthstar Geographics';

function pickerStyle(): StyleSpecification {
  return {
    version: 8,
    sources: { satellite: { type: 'raster', tiles: [SATELLITE_TILES], tileSize: 256, maxzoom: 18, attribution: ATTRIBUTION } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#e9d6bd' } },
      { id: 'satellite', type: 'raster', source: 'satellite' },
    ],
  };
}

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Outside the pilot area (rough Al Dhafra box): a soft warning, not an error. */
export function isFarFromLiwa(c: LatLng): boolean {
  return c.latitude < 22.5 || c.latitude > 24.5 || c.longitude < 51.5 || c.longitude > 55.5;
}

export function validCoordinates(c: LatLng | null): c is LatLng {
  return !!c && Number.isFinite(c.latitude) && Number.isFinite(c.longitude) && Math.abs(c.latitude) <= 90 && Math.abs(c.longitude) <= 180;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

export function MapPicker({ value, onChange, disabled }: { value: LatLng | null; onChange: (c: LatLng) => void; disabled?: boolean }) {
  const t = useT(branchesCopy);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const [mapFailed, setMapFailed] = useState(false);
  const [geo, setGeo] = useState<'idle' | 'busy' | 'denied' | 'unavailable'>('idle');
  const [lat, setLat] = useState(value ? String(value.latitude) : '');
  const [lng, setLng] = useState(value ? String(value.longitude) : '');
  const [shown, setShown] = useState(value);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // Keep the typed fields in step with a pin moved on the map.
  if (value !== shown) {
    setShown(value);
    if (value) {
      setLat(String(value.latitude));
      setLng(String(value.longitude));
    }
  }

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let created: MapLibreMap | null = null;
    import('maplibre-gl')
      .then((ml) => {
        if (cancelled || !container.current) return;
        // Served from this app (basePath /business); see scripts/copy-map-worker.mjs.
        ml.setWorkerUrl(`/business/vendor/maplibre-gl-worker.mjs?v=${ml.getVersion()}`);
        const start = value ? ([value.longitude, value.latitude] as [number, number]) : LIWA_CENTER;
        created = new ml.Map({
          container: container.current,
          style: pickerStyle(),
          center: start,
          zoom: value ? 15 : 11,
          attributionControl: false,
          cooperativeGestures: true,
          dragRotate: false,
          pitchWithRotate: false,
        });
        created.addControl(new ml.AttributionControl({ compact: true }), 'bottom-right');
        created.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
        const pin = new ml.Marker({ color: '#141517', draggable: !disabled }).setLngLat(start).addTo(created);
        pin.on('dragend', () => {
          const at = pin.getLngLat();
          onChangeRef.current({ latitude: round(at.lat), longitude: round(at.lng) });
        });
        created.on('click', (e) => {
          if (disabled) return;
          pin.setLngLat(e.lngLat);
          onChangeRef.current({ latitude: round(e.lngLat.lat), longitude: round(e.lngLat.lng) });
        });
        created.on('error', () => undefined);
        map.current = created;
        marker.current = pin;
      })
      .catch(() => {
        if (!cancelled) setMapFailed(true);
      });
    return () => {
      cancelled = true;
      created?.remove();
      map.current = null;
      marker.current = null;
    };
    // The map is created once per editor; later changes move the pin below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow value changes that did not come from the map (typed coordinates, geolocation).
  useEffect(() => {
    if (!value || !marker.current || !map.current) return;
    const at = marker.current.getLngLat();
    if (Math.abs(at.lat - value.latitude) < 1e-7 && Math.abs(at.lng - value.longitude) < 1e-7) return;
    marker.current.setLngLat([value.longitude, value.latitude]);
    map.current.easeTo({ center: [value.longitude, value.latitude], zoom: Math.max(map.current.getZoom(), 14), duration: 400 });
  }, [value]);

  function locate() {
    if (!('geolocation' in navigator)) {
      setGeo('unavailable');
      return;
    }
    setGeo('busy');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo('idle');
        onChange({ latitude: round(pos.coords.latitude), longitude: round(pos.coords.longitude) });
      },
      (err) => setGeo(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }

  function typed(nextLat: string, nextLng: string) {
    setLat(nextLat);
    setLng(nextLng);
    const c = { latitude: Number(nextLat), longitude: Number(nextLng) };
    if (nextLat.trim() && nextLng.trim() && validCoordinates(c)) onChange(c);
  }

  return (
    <div className={p.stackTight}>
      {mapFailed ? (
        <Notice tone="pending">{t('editor.mapFailed')}</Notice>
      ) : (
        <div ref={container} className={b.map} role="application" aria-label={t('editor.mapLabel')} />
      )}
      <div className={p.actions}>
        <Button type="button" variant="secondary" size="s" iconStart={<IconPin size={16} />} onClick={locate} loading={geo === 'busy'} loadingLabel={t('editor.locating')} disabled={disabled}>
          {t('editor.useMyLocation')}
        </Button>
        {validCoordinates(value) && (
          <a className={b.mapsLink} href={`https://www.google.com/maps?q=${value.latitude},${value.longitude}`} target="_blank" rel="noopener noreferrer">
            {t('editor.checkMaps')} <IconExternal size={14} aria-hidden="true" />
          </a>
        )}
      </div>
      {geo === 'denied' && <p className={`${p.small} ${p.muted}`}>{t('editor.geoDenied')}</p>}
      {geo === 'unavailable' && <p className={`${p.small} ${p.muted}`}>{t('editor.geoUnavailable')}</p>}
      {validCoordinates(value) && isFarFromLiwa(value) && <Notice tone="pending">{t('editor.farAway')}</Notice>}
      <details className={b.coords} open={mapFailed || undefined}>
        <summary>{t('editor.coordinates')}</summary>
        <div className={p.grid2}>
          <Field label={t('editor.latitude')}>
            <Input type="number" inputMode="decimal" step="any" min={-90} max={90} value={lat} onChange={(e) => typed(e.target.value, lng)} disabled={disabled} />
          </Field>
          <Field label={t('editor.longitude')}>
            <Input type="number" inputMode="decimal" step="any" min={-180} max={180} value={lng} onChange={(e) => typed(lat, e.target.value)} disabled={disabled} />
          </Field>
        </div>
      </details>
    </div>
  );
}
