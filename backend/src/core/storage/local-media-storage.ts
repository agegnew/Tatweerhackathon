import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppConfig } from '../config/app-config';
import { DomainError } from '../http/errors';
import { ByteRange, MediaStorage, ObjectInfo, UploadTarget } from './media-storage';
import { assertSafeObjectKey, isPublicObjectKey } from './object-keys';

export type GrantPurpose = 'put' | 'get';

/** Decoded, signature-verified capability carried in a local-adapter URL. */
export interface SignedObjectGrant {
  purpose: GrantPurpose;
  assetId: string;
  objectKey: string;
  contentType: string;
  /** Upload grants only: exact maximum byte count accepted. */
  maxBytes?: number;
  expiresAt: Date;
}

/** Result of streaming an upload into a private staging file. Nothing is visible until `commit()`. */
export interface StagedUpload {
  size: number;
  commit(): Promise<void>;
  discard(): Promise<void>;
}

interface TokenPayload {
  p: GrantPurpose;
  a: string;
  k: string;
  c: string;
  m?: number;
  e: number;
}

/**
 * Development/demo filesystem adapter (D-IMPL-06). Objects live under MEDIA_LOCAL_DIR; the API serves
 * them through `/v1/media/objects/...` routes:
 *   PUT  /v1/media/objects/upload/<token>   HMAC-signed, expiring, content-type and size bound upload
 *   GET  /v1/media/objects/private/<token>  HMAC-signed, short-lived private read
 *   GET  /v1/media/objects/public/<assetId>/<file>  approved derivatives only (checked against the DB)
 * Tokens are `base64url(json).base64url(hmac)`, keyed by a secret derived from TOKEN_PEPPER. Production
 * refuses this adapter; a cloud adapter would issue provider pre-signed URLs instead.
 */
@Injectable()
export class LocalMediaStorage extends MediaStorage {
  readonly adapter = 'local';
  private readonly root: string;
  private readonly signingKey: Buffer;
  private readonly apiBase: string;

  constructor(config: AppConfig) {
    super();
    if (config.env.APP_ENV === 'production') throw new Error('Invalid configuration: production refuses the local media storage adapter');
    this.root = path.resolve(config.env.MEDIA_LOCAL_DIR);
    this.signingKey = createHmac('sha256', config.env.TOKEN_PEPPER).update('liwa:media-storage-signing:v1').digest();
    this.apiBase = config.env.PUBLIC_API_BASE_URL.replace(/\/+$/, '');
  }

  createUploadTarget(input: { assetId: string; objectKey: string; contentType: string; maxBytes: number; expiresAt: Date }): UploadTarget {
    assertSafeObjectKey(input.objectKey);
    const token = this.sign({
      p: 'put',
      a: input.assetId,
      k: input.objectKey,
      c: input.contentType,
      m: input.maxBytes,
      e: Math.floor(input.expiresAt.getTime() / 1000),
    });
    return {
      url: `${this.apiBase}/v1/media/objects/upload/${token}`,
      headers: { 'Content-Type': input.contentType },
      expiresAt: input.expiresAt,
    };
  }

  createReadLink(input: { assetId: string; objectKey: string; contentType: string; expiresAt: Date }): string {
    assertSafeObjectKey(input.objectKey);
    const token = this.sign({
      p: 'get',
      a: input.assetId,
      k: input.objectKey,
      c: input.contentType,
      e: Math.floor(input.expiresAt.getTime() / 1000),
    });
    return `${this.apiBase}/v1/media/objects/private/${token}`;
  }

  publicUrl(objectKey: string): string {
    if (!isPublicObjectKey(objectKey)) throw new Error('Only public derivative keys have a public URL');
    return `${this.apiBase}/v1/media/objects/${objectKey}`;
  }

  /** Verifies signature, purpose and expiry. 403 for a forged/altered token, 410 for an expired one. */
  verifyToken(token: string, purpose: GrantPurpose): SignedObjectGrant {
    const invalid = () => new DomainError(403, 'MEDIA_SIGNATURE_INVALID', 'The media link signature is invalid');
    if (typeof token !== 'string' || token.length > 2048) throw invalid();
    const dot = token.indexOf('.');
    if (dot <= 0 || dot !== token.lastIndexOf('.')) throw invalid();
    const body = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1), 'base64url');
    const expected = createHmac('sha256', this.signingKey).update(body).digest();
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalid();
    let payload: TokenPayload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    } catch {
      throw invalid();
    }
    if (payload.p !== purpose || typeof payload.k !== 'string' || typeof payload.a !== 'string' || typeof payload.e !== 'number') {
      throw invalid();
    }
    try {
      assertSafeObjectKey(payload.k);
    } catch {
      throw invalid();
    }
    if (payload.e * 1000 <= Date.now()) throw new DomainError(410, 'MEDIA_LINK_EXPIRED', 'The media link has expired; request a new one');
    return {
      purpose: payload.p,
      assetId: payload.a,
      objectKey: payload.k,
      contentType: payload.c,
      maxBytes: payload.m,
      expiresAt: new Date(payload.e * 1000),
    };
  }

  /**
   * Streams an upload body into a staging file next to the target, enforcing `maxBytes` on the actual bytes
   * received (a declared Content-Length is never trusted). Exceeding the bound fails with 413 and leaves nothing.
   */
  async receive(objectKey: string, source: Readable, maxBytes: number): Promise<StagedUpload> {
    const finalPath = this.pathFor(objectKey);
    await fs.mkdir(path.dirname(finalPath), { recursive: true });
    const partPath = `${finalPath}.part-${randomBytes(8).toString('hex')}`;
    let size = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        const out = createWriteStream(partPath, { flags: 'wx' });
        let failed = false;
        const fail = (err: unknown) => {
          if (failed) return;
          failed = true;
          out.destroy();
          // Keep consuming (and discarding) the request so the error response can still be delivered.
          source.resume();
          reject(err);
        };
        source.on('data', (chunk: Buffer) => {
          if (failed) return;
          size += chunk.length;
          if (size > maxBytes) {
            fail(new DomainError(413, 'PAYLOAD_TOO_LARGE', `The upload exceeds the ${maxBytes}-byte limit of this upload intent`));
            return;
          }
          if (!out.write(chunk)) {
            source.pause();
            out.once('drain', () => source.resume());
          }
        });
        source.once('end', () => {
          if (!failed) out.end();
        });
        source.once('aborted', () => fail(new DomainError(400, 'UPLOAD_ABORTED', 'The upload was interrupted')));
        source.once('error', fail);
        out.once('error', fail);
        out.once('finish', () => {
          if (!failed) resolve();
        });
        if (source.readableEnded) out.end();
      });
    } catch (err) {
      await fs.rm(partPath, { force: true }).catch(() => undefined);
      throw err;
    }
    return {
      size,
      commit: () => fs.rename(partPath, finalPath),
      discard: () => fs.rm(partPath, { force: true }),
    };
  }

  async stat(objectKey: string): Promise<ObjectInfo | null> {
    try {
      const s = await fs.stat(this.pathFor(objectKey));
      return s.isFile() ? { size: s.size } : null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async read(objectKey: string, range?: ByteRange): Promise<Buffer> {
    const file = this.pathFor(objectKey);
    if (!range) return fs.readFile(file);
    const length = Math.max(0, range.end - range.start);
    const handle = await fs.open(file, 'r');
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buf, 0, length, range.start);
      return buf.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  createReadStream(objectKey: string, range?: ByteRange): Readable {
    const file = this.pathFor(objectKey);
    if (range && range.end <= range.start) return Readable.from([]);
    return createReadStream(file, range ? { start: range.start, end: range.end - 1 } : undefined);
  }

  async write(objectKey: string, data: Buffer | AsyncIterable<Buffer>): Promise<void> {
    const finalPath = this.pathFor(objectKey);
    await fs.mkdir(path.dirname(finalPath), { recursive: true });
    const tmp = `${finalPath}.tmp-${randomBytes(8).toString('hex')}`;
    try {
      if (Buffer.isBuffer(data)) await fs.writeFile(tmp, data, { flag: 'wx' });
      else await pipeline(Readable.from(data), createWriteStream(tmp, { flags: 'wx' }));
      await fs.rename(tmp, finalPath);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async delete(objectKey: string): Promise<void> {
    await fs.rm(this.pathFor(objectKey), { force: true });
  }

  private pathFor(objectKey: string): string {
    assertSafeObjectKey(objectKey);
    const full = path.resolve(this.root, ...objectKey.split('/'));
    if (!full.startsWith(this.root + path.sep)) throw new Error('Object key escapes the storage root');
    return full;
  }

  private sign(payload: TokenPayload): string {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.signingKey).update(body).digest('base64url');
    return `${body}.${sig}`;
  }
}
