import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { MediaService } from './media.service';

const LocalizedText = z.strictObject({
  en: z.string().trim().min(1).max(4000),
  ar: z.string().max(4000).optional(),
});

/** OpenAPI UploadInput. Strict: no client field can choose an object key, a status or a "public" flag. */
const UploadInput = z.strictObject({
  businessId: z.uuid().optional(),
  regionId: z.uuid(),
  kind: z.enum(['IMAGE', 'VIDEO', 'DOCUMENT']),
  mimeType: z.string().trim().toLowerCase().min(3).max(100),
  sizeBytes: z.number().int().min(1).max(104_857_600),
  filename: z.string().min(1).max(255),
  altText: LocalizedText.optional(),
});

@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** createUploadIntent — media.upload. The replay body holds a signed URL, so it is stored encrypted. */
  @Post('upload-intents')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createUploadIntent', { sensitive: true })
  async createUploadIntent(@CurrentActor() actor: Actor, @Body(new ZodPipe(UploadInput)) body: z.infer<typeof UploadInput>) {
    return ok(await this.media.createUploadIntent(actor, body));
  }

  /** completeUpload — asset uploader. */
  @Post(':assetId/complete')
  @HttpCode(202)
  @RequireUser()
  @Idempotent('completeUpload')
  async completeUpload(@CurrentActor() actor: Actor, @Param('assetId') assetId: string) {
    return ok(await this.media.completeUpload(actor, assetId));
  }

  /** getMediaStatus — asset owner or reviewer. */
  @Get(':assetId')
  @RequireUser()
  async getMediaStatus(@CurrentActor() actor: Actor, @Param('assetId') assetId: string) {
    return ok(await this.media.getStatus(actor, assetId));
  }

  /** getPrivateMediaLink — asset owner or assigned regional reviewer; audited. */
  @Get(':assetId/private-link')
  @RequireUser()
  @Header('Cache-Control', 'no-store')
  async getPrivateMediaLink(@CurrentActor() actor: Actor, @Param('assetId') assetId: string) {
    return ok(await this.media.privateLink(actor, assetId));
  }
}
