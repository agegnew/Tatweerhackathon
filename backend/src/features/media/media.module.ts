import { Module } from '@nestjs/common';
import { MediaPrivacyContributor } from './media.privacy';
import { StorageModule } from '../../core/storage/storage.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { MediaObjectsController } from './media-objects.controller';
import { MediaProcessor } from './media-processor.service';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

/**
 * BE-008 media: upload intents, inspection/processing, private links and public derivatives.
 * Jobs: media.process-pending (PROCESSING assets incl. P1 video), media.expire-uploads (abandoned intents).
 */
@Module({
  imports: [MembershipsModule, StorageModule],
  controllers: [MediaController, MediaObjectsController],
  providers: [MediaService, MediaProcessor, MediaPrivacyContributor],
  exports: [MediaService],
})
export class MediaModule {}
