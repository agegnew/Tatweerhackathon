import { Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { MapProvider } from './map-provider';
import { MapboxMapProvider } from './mapbox.map-provider';
import { StraightLineMapProvider } from './straight-line.map-provider';
import { TravelEstimator } from './travel-estimator';

/** Per-request timeout for the external directions call; the estimator adds its own hard deadline. */
export const MAPBOX_TIMEOUT_MS = 1500;

/**
 * Map provider wiring (09-SYSTEM-ARCHITECTURE §5). `MAP_PROVIDER=straight-line` (default) uses the
 * deterministic estimator; `MAP_PROVIDER=mapbox` requires MAPBOX_TOKEN (validated by parseEnv) and
 * falls back to labeled straight-line estimates when Mapbox is slow or failing.
 */
@Module({
  providers: [
    {
      provide: MapProvider,
      inject: [AppConfig],
      useFactory: (config: AppConfig): MapProvider =>
        config.env.MAP_PROVIDER === 'mapbox' && config.env.MAPBOX_TOKEN
          ? new MapboxMapProvider(config.env.MAPBOX_TOKEN, { timeoutMs: MAPBOX_TIMEOUT_MS })
          : new StraightLineMapProvider(),
    },
    TravelEstimator,
  ],
  exports: [MapProvider, TravelEstimator],
})
export class MapsModule {}
