'use client';

import 'leaflet/dist/leaflet.css';
import type { Map as LeafletMap, Marker } from 'leaflet';
import { useEffect, useRef } from 'react';
import s from '@/core/ui/site.module.css';

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  title: string;
  meta?: string;
  href?: string;
  letter: string;
}

interface Props {
  pins: MapPin[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Scroll-wheel zoom off where the map sits inside a scrolling page. */
  scrollZoom?: boolean;
  maxZoom?: number;
  label?: string;
}

// Liwa oasis, between Mezaira'a and the dunes: where the map opens before any pin is known.
const LIWA_CENTER: [number, number] = [23.12, 53.77];

function popupContent(pin: MapPin): HTMLElement {
  // Built from DOM nodes, not HTML strings: business names come from merchants.
  const root = document.createElement('div');
  const name = document.createElement('strong');
  name.className = s.popupName;
  name.textContent = pin.title;
  root.append(name);
  if (pin.meta) {
    const meta = document.createElement('span');
    meta.className = s.popupMeta;
    meta.textContent = pin.meta;
    root.append(meta);
  }
  if (pin.href) {
    const link = document.createElement('a');
    link.className = s.popupLink;
    link.href = pin.href;
    link.textContent = 'Visit the store';
    root.append(link);
  }
  return root;
}

export function LiwaMap({ pins, selectedId, onSelect, scrollZoom = false, maxZoom = 15, label }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const onSelectRef = useRef(onSelect);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let created: LeafletMap | null = null;
    const placed = markers.current;
    void import('leaflet').then((L) => {
      if (cancelled || !el.current) return;
      created = L.map(el.current, { center: LIWA_CENTER, zoom: 12, scrollWheelZoom: scrollZoom, zoomControl: true, attributionControl: true });
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 18,
        attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
      }).addTo(created);
      map.current = created;
      el.current.dispatchEvent(new Event('liwa-map-ready'));
    });
    return () => {
      cancelled = true;
      created?.remove();
      map.current = null;
      placed.clear();
    };
  }, [scrollZoom]);

  // Keep markers in step with the pins.
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    let cancelled = false;
    const draw = () =>
      void import('leaflet').then((L) => {
        const m = map.current;
        if (cancelled || !m) return;
        markers.current.forEach((mk) => mk.remove());
        markers.current.clear();
        for (const pin of pins) {
          const icon = L.divIcon({ className: s.pin, html: `<span class="${s.pinShape}"><span>${pin.letter.replace(/[^\p{L}\p{N}]/gu, '')}</span></span>`, iconSize: [38, 38] });
          const mk = L.marker([pin.lat, pin.lng], { icon, title: pin.title, keyboard: true })
            .bindPopup(popupContent(pin), { closeButton: true, offset: [0, -40] })
            .on('click', () => onSelectRef.current?.(pin.id))
            .addTo(m);
          markers.current.set(pin.id, mk);
        }
        if (pins.length) {
          m.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng] as [number, number])), { padding: [60, 60], maxZoom });
        }
      });
    if (map.current) draw();
    else node.addEventListener('liwa-map-ready', draw, { once: true });
    return () => {
      cancelled = true;
      node.removeEventListener('liwa-map-ready', draw);
    };
  }, [pins, maxZoom]);

  // Follow the selection from outside (the list).
  useEffect(() => {
    if (!selectedId) return;
    const m = map.current;
    const mk = markers.current.get(selectedId);
    markers.current.forEach((other, id) => other.getElement()?.classList.toggle(s.pinActive, id === selectedId));
    if (m && mk) {
      m.flyTo(mk.getLatLng(), Math.max(m.getZoom(), maxZoom), { duration: 0.6 });
      mk.openPopup();
    }
  }, [selectedId, maxZoom]);

  return (
    <>
      <div ref={el} className={s.map} role="region" aria-label="Map of Liwa businesses" />
      {label && <span className={s.mapLabel}>{label}</span>}
    </>
  );
}
