import { Controller, Get, HttpCode, Param, Put, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DomainError } from '../../core/http/errors';
import { SkipCsrf } from '../../core/security/decorators';
import { LocalMediaStorage } from '../../core/storage/local-media-storage';
import { MediaStorage } from '../../core/storage/media-storage';
import { MediaService } from './media.service';

/**
 * Transport routes of the local storage adapter (not part of the OpenAPI product contract). Each route is
 * narrowly scoped: the upload PUT and private GET are authorized by an HMAC-signed, expiring grant bound to
 * one asset/object/content type (no session, hence @SkipCsrf on the PUT); the public GET serves only the
 * current derivative of an APPROVED image/video, re-checked against the database on every request.
 */
@Controller('media/objects')
export class MediaObjectsController {
  constructor(
    private readonly media: MediaService,
    private readonly local: LocalMediaStorage,
    private readonly storage: MediaStorage,
  ) {}

  @Put('upload/:token')
  @SkipCsrf()
  @HttpCode(204)
  async upload(@Param('token') token: string, @Req() req: Request): Promise<void> {
    const grant = this.local.verifyToken(token, 'put');
    const contentType = (req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (contentType !== grant.contentType) {
      throw new DomainError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must match the upload intent');
    }
    const declared = Number(req.header('content-length') ?? NaN);
    if (Number.isFinite(declared) && declared > (grant.maxBytes ?? 0)) {
      throw new DomainError(413, 'PAYLOAD_TOO_LARGE', 'The upload exceeds the declared size of this upload intent');
    }
    await this.media.acceptLocalUpload(grant, req);
  }

  @Get('private/:token')
  async privateObject(@Param('token') token: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const grant = this.local.verifyToken(token, 'get');
    const object = await this.media.resolvePrivateObject(grant);
    const ext = object.mimeType === 'application/pdf' ? 'pdf' : object.mimeType.split('/')[1];
    res.setHeader('Content-Type', object.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader(
      'Content-Disposition',
      `${object.mimeType.startsWith('image/') ? 'inline' : 'attachment'}; filename="${object.id}.${ext}"`,
    );
    return new StreamableFile(this.storage.createReadStream(object.objectKey));
  }

  @Get('public/:assetId/:file')
  async publicObject(
    @Param('assetId') assetId: string,
    @Param('file') file: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const object = await this.media.resolvePublicObject(assetId, file);
    const info = await this.storage.stat(object.objectKey);
    if (!info) throw new DomainError(404, 'NOT_FOUND', 'Resource not found');
    res.setHeader('Content-Type', object.mimeType);
    res.setHeader('Content-Length', String(info.size));
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return new StreamableFile(this.storage.createReadStream(object.objectKey));
  }
}
