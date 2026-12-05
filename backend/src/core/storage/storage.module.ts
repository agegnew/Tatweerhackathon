import { Module } from '@nestjs/common';
import { AppConfig } from '../config/app-config';
import { LocalMediaStorage } from './local-media-storage';
import { MediaStorage } from './media-storage';

/**
 * Media object storage (core/storage). MEDIA_STORAGE=local is the only adapter today (D-IMPL-06); the
 * local adapter refuses to start in production. Feature code depends on the MediaStorage port; only the
 * local signed-URL transport routes use LocalMediaStorage directly.
 */
@Module({
  providers: [
    { provide: LocalMediaStorage, inject: [AppConfig], useFactory: (config: AppConfig) => new LocalMediaStorage(config) },
    { provide: MediaStorage, useExisting: LocalMediaStorage },
  ],
  exports: [MediaStorage, LocalMediaStorage],
})
export class StorageModule {}
