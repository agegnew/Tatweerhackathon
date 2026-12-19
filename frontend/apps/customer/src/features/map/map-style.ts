import type { SkySpecification, StyleSpecification } from 'maplibre-gl';

import { DEM_MAX_ZOOM } from '@/core/dem-tiles';

// Satellite imagery draped over real terrain, lit like late afternoon in the Empty Quarter.
// Imagery: Esri World Imagery. Elevation: AWS Terrain Tiles (Terrarium encoding), passed through this origin
// (dem-tiles.ts explains why). Neither needs an API key; both require the attribution shown on the map.

/** Absolute: MapLibre fetches tiles from its worker. */
function demTiles(): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}/map-tiles/dem/{z}/{x}/{y}`;
}
const SATELLITE_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export const ATTRIBUTION = 'Imagery © Esri, Maxar, Earthstar Geographics. Terrain © Mapzen, AWS Terrain Tiles.';

/** Liwa oasis: the crescent of villages along the northern edge of the Rub' al Khali. */
export const LIWA_CENTER: [number, number] = [53.77, 23.1];

/** Dunes in Liwa rise 100 to 300 m over short distances; a little exaggeration lets the eye read them. */
export const TERRAIN_EXAGGERATION = 1.6;

export const SKY: SkySpecification = {
  'sky-color': '#a9c2dc',
  'horizon-color': '#f6d9bd',
  'fog-color': '#f1d6bb',
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.7,
  'fog-ground-blend': 0.55,
  'atmosphere-blend': 0.6,
};

export const ROUTE_SOURCE = 'liwa-route';

export function liwaStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      satellite: { type: 'raster', tiles: [SATELLITE_TILES], tileSize: 256, maxzoom: 18, attribution: ATTRIBUTION },
      // Two sources with the same tiles: MapLibre draws hillshade badly from the terrain's own source. The browser and
      // the server fetch each tile once.
      dem: { type: 'raster-dem', tiles: [demTiles()], encoding: 'terrarium', tileSize: 256, maxzoom: DEM_MAX_ZOOM },
      hillshadeDem: { type: 'raster-dem', tiles: [demTiles()], encoding: 'terrarium', tileSize: 256, maxzoom: DEM_MAX_ZOOM },
      [ROUTE_SOURCE]: {
        type: 'geojson',
        lineMetrics: true,
        data: { type: 'FeatureCollection', features: [] },
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#e9d6bd' } },
      {
        id: 'satellite',
        type: 'raster',
        source: 'satellite',
        paint: { 'raster-saturation': 0.05, 'raster-contrast': 0.08, 'raster-brightness-max': 0.97, 'raster-fade-duration': 250 },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'hillshadeDem',
        paint: {
          'hillshade-illumination-anchor': 'map',
          'hillshade-illumination-direction': 250,
          'hillshade-exaggeration': 0.4,
          'hillshade-shadow-color': '#3b2a4a',
          'hillshade-highlight-color': '#ffe2b8',
          'hillshade-accent-color': '#5a3d3a',
        },
      },
      {
        id: 'route-casing',
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': 'rgba(20, 21, 23, 0.38)', 'line-width': 9, 'line-blur': 3 },
      },
      {
        id: 'route-line',
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 4.5 },
      },
    ],
    terrain: { source: 'dem', exaggeration: TERRAIN_EXAGGERATION },
    sky: SKY,
  };
}

const NIGHT_SKY: SkySpecification = {
  'sky-color': '#070a1c',
  'horizon-color': '#3a2c52',
  'fog-color': '#1b1730',
  'sky-horizon-blend': 0.7,
  'horizon-fog-blend': 0.8,
  'fog-ground-blend': 0.6,
  'atmosphere-blend': 0.2,
};

/** The same places under moonlight, for the live wall: dark enough that a lit shop is the brightest thing on it. */
export function nightStyle(): StyleSpecification {
  const day = liwaStyle();
  return {
    ...day,
    layers: day.layers
      .filter((layer) => layer.type !== 'line')
      .map((layer) => {
        if (layer.type === 'background') return { ...layer, paint: { 'background-color': '#0b0d18' } };
        if (layer.type === 'raster') {
          return {
            ...layer,
            paint: { 'raster-saturation': -0.35, 'raster-contrast': 0.3, 'raster-brightness-max': 0.6, 'raster-hue-rotate': 190, 'raster-fade-duration': 0 },
          };
        }
        if (layer.type === 'hillshade') {
          return {
            ...layer,
            paint: { ...layer.paint, 'hillshade-exaggeration': 0.75, 'hillshade-shadow-color': '#03040c', 'hillshade-highlight-color': '#8d7bb0' },
          };
        }
        return layer;
      }),
    terrain: { source: 'dem', exaggeration: 3 },
    sky: NIGHT_SKY,
  };
}
