import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Db, Row } from '../../core/database/db';
import { JobRegistry } from '../../core/jobs/job-registry';
import {
  ContentRejected,
  freeBoxHeader,
  inspectPdf,
  isMp4MetadataBox,
  Mp4Box,
  mp4DurationSeconds,
  neutralizeMp4Metadata,
  sanitizeImage,
  scanMp4TopLevel,
  sniffContent,
} from '../../core/storage/inspection';
import { MediaStorage } from '../../core/storage/media-storage';
import { derivativeObjectKey } from '../../core/storage/object-keys';
import {
  ABANDONED_UPLOAD_GRACE_SECONDS,
  DERIVATIVE_EXT,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_SIDE,
  MAX_MP4_MOVIE_HEADER_BYTES,
  MAX_PROCESSING_ATTEMPTS,
  MAX_VIDEO_SECONDS,
  MEDIA_POLICY,
  MediaKind,
  processingBackoffSeconds,
} from './media.policy';

type Outcome =
  | {
      status: 'APPROVED';
      approvedObjectKey: string | null;
      width?: number;
      height?: number;
      durationSeconds?: number;
      sha256: string;
    }
  | { status: 'REJECTED' | 'QUARANTINED'; reason: string };

export type ProcessResult = 'DONE' | 'RETRY' | 'SKIPPED';

export const MEDIA_PROCESS_JOB = 'media.process-pending';
export const MEDIA_EXPIRE_UPLOADS_JOB = 'media.expire-uploads';

/**
 * Asset processing state machine: PROCESSING → APPROVED | REJECTED | QUARANTINED.
 *  - IMAGE: structure validated, metadata (EXIF/GPS, XMP, text chunks) and trailing bytes stripped, dimensions
 *    bounded; the cleaned copy is written as the public derivative under a fresh unguessable key.
 *  - DOCUMENT: validated (PDF screen or image structure) and APPROVED as private evidence; never a derivative.
 *  - VIDEO (P1, worker job only): MP4/QuickTime container validated, duration ≤ 60 s read from the movie
 *    header, user metadata boxes blanked in place. This is NOT transcoding: the derivative carries the
 *    uploader's original codec streams; a real transcoder adapter can replace this step later.
 * Unexpected failures (storage I/O) keep the asset PROCESSING with bounded exponential retries; after
 * MAX_PROCESSING_ATTEMPTS it becomes REJECTED. The original is never public in any state.
 */
@Injectable()
export class MediaProcessor implements OnModuleInit {
  private readonly logger = new Logger('MediaProcessor');

  constructor(
    private readonly db: Db,
    private readonly storage: MediaStorage,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: MEDIA_PROCESS_JOB, intervalMs: 15_000, run: async () => void (await this.processDue()) });
    this.jobs.register({ name: MEDIA_EXPIRE_UPLOADS_JOB, intervalMs: 5 * 60_000, run: async () => void (await this.expireAbandonedUploads()) });
  }

  /** Processes due PROCESSING assets (each in its own transaction, skipping rows locked elsewhere). */
  async processDue(limit = 20): Promise<number> {
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM media_assets
        WHERE status = 'PROCESSING' AND (next_processing_at IS NULL OR next_processing_at <= now())
        ORDER BY next_processing_at NULLS FIRST, id LIMIT $1`,
      [limit],
    );
    let done = 0;
    for (const { id } of due) {
      if ((await this.processOne(id)) === 'DONE') done++;
    }
    return done;
  }

  /** Runs the pipeline for one PROCESSING asset. Joins an ambient transaction (completeUpload) when present. */
  async processOne(assetId: string): Promise<ProcessResult> {
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne(`SELECT * FROM media_assets WHERE id = $1 AND status = 'PROCESSING' FOR UPDATE SKIP LOCKED`, [
        assetId,
      ]);
      if (!row) return 'SKIPPED';
      const attempts = Number(row.processing_attempts) + 1;
      let outcome: Outcome;
      try {
        outcome = await this.pipeline(row);
      } catch (err) {
        if (err instanceof ContentRejected) {
          outcome = { status: err.verdict, reason: `${err.code}: ${err.message}` };
        } else {
          const message = String((err as Error)?.message ?? err).slice(0, 500);
          this.logger.warn(`processing ${assetId} failed (attempt ${attempts}): ${message}`);
          if (attempts >= MAX_PROCESSING_ATTEMPTS) {
            await this.db.exec(
              `UPDATE media_assets SET status = 'REJECTED', status_reason = $2, processing_attempts = $3, processing_error = $4,
                      next_processing_at = NULL, updated_at = now() WHERE id = $1`,
              [assetId, 'PROCESSING_FAILED: The file could not be processed; upload it again', attempts, message],
            );
            return 'DONE';
          }
          await this.db.exec(
            `UPDATE media_assets SET processing_attempts = $2, processing_error = $3,
                    next_processing_at = now() + make_interval(secs => $4), updated_at = now() WHERE id = $1`,
            [assetId, attempts, message, processingBackoffSeconds(attempts)],
          );
          return 'RETRY';
        }
      }
      if (outcome.status === 'APPROVED') {
        await this.db.exec(
          `UPDATE media_assets SET status = 'APPROVED', approved_object_key = $2, width = $3, height = $4, duration_seconds = $5,
                  content_sha256 = $6, status_reason = NULL, processing_attempts = $7, processing_error = NULL,
                  next_processing_at = NULL, updated_at = now() WHERE id = $1`,
          [
            assetId,
            outcome.approvedObjectKey,
            outcome.width ?? null,
            outcome.height ?? null,
            outcome.durationSeconds ?? null,
            outcome.sha256,
            attempts,
          ],
        );
      } else {
        await this.db.exec(
          `UPDATE media_assets SET status = $2, status_reason = $3, approved_object_key = NULL, processing_attempts = $4,
                  processing_error = NULL, next_processing_at = NULL, updated_at = now() WHERE id = $1`,
          [assetId, outcome.status, outcome.reason, attempts],
        );
      }
      return 'DONE';
    });
  }

  /**
   * Closes upload intents that were never completed and deletes any staged bytes (controlled deletion of
   * uninspected content). Completed assets are untouched.
   */
  async expireAbandonedUploads(limit = 100): Promise<number> {
    const rows = await this.db.query<{ id: string; object_key: string }>(
      `UPDATE media_assets SET status = 'REJECTED', status_reason = 'UPLOAD_EXPIRED: The upload was not completed in time', updated_at = now()
        WHERE id IN (SELECT id FROM media_assets WHERE status = 'PENDING_UPLOAD'
                       AND upload_expires_at < now() - make_interval(secs => $1) ORDER BY upload_expires_at LIMIT $2 FOR UPDATE SKIP LOCKED)
        RETURNING id, object_key`,
      [ABANDONED_UPLOAD_GRACE_SECONDS, limit],
    );
    for (const r of rows) await this.storage.delete(r.object_key).catch(() => undefined);
    return rows.length;
  }

  private async pipeline(row: Row): Promise<Outcome> {
    const kind = row.kind as MediaKind;
    const info = await this.storage.stat(row.object_key);
    if (!info) throw new Error('uploaded object is missing from storage');
    if (info.size > MEDIA_POLICY[kind].maxBytes) {
      return { status: 'REJECTED', reason: 'FILE_TOO_LARGE: The file exceeds the size limit' };
    }
    if (kind === 'VIDEO') return this.processVideo(row, info.size);
    const original = await this.storage.read(row.object_key);
    const detected = sniffContent(original.subarray(0, 64 * 1024));
    if (!detected || detected.mime !== row.mime_type) {
      return { status: 'QUARANTINED', reason: 'CONTENT_TYPE_MISMATCH: The file content does not match its declared type' };
    }
    const sha256 = createHash('sha256').update(original).digest('hex');
    if (kind === 'DOCUMENT') {
      if (detected.mime === 'application/pdf') {
        inspectPdf(original);
        return { status: 'APPROVED', approvedObjectKey: null, sha256 };
      }
      const image = this.checkedImage(original, detected.mime);
      return { status: 'APPROVED', approvedObjectKey: null, width: image.width, height: image.height, sha256 };
    }
    const image = this.checkedImage(original, detected.mime);
    const key = derivativeObjectKey(row.id, DERIVATIVE_EXT[detected.mime]);
    await this.storage.write(key, image.data);
    return { status: 'APPROVED', approvedObjectKey: key, width: image.width, height: image.height, sha256 };
  }

  private checkedImage(original: Buffer, mime: string) {
    const image = sanitizeImage(original, mime);
    if (image.width > MAX_IMAGE_SIDE || image.height > MAX_IMAGE_SIDE || image.width * image.height > MAX_IMAGE_PIXELS) {
      throw new ContentRejected('REJECTED', 'DIMENSIONS_OUT_OF_RANGE', 'Image dimensions exceed the allowed bounds');
    }
    return image;
  }

  private async processVideo(row: Row, size: number): Promise<Outcome> {
    const key = row.object_key as string;
    const head = await this.storage.read(key, { start: 0, end: Math.min(size, 64 * 1024) });
    const detected = sniffContent(head);
    if (!detected || detected.mime !== row.mime_type) {
      return { status: 'QUARANTINED', reason: 'CONTENT_TYPE_MISMATCH: The file content does not match its declared type' };
    }
    const boxes = await scanMp4TopLevel((start, end) => this.storage.read(key, { start, end }), size);
    const moovBox = boxes.find((b) => b.type === 'moov')!;
    if (moovBox.size > MAX_MP4_MOVIE_HEADER_BYTES) {
      return { status: 'REJECTED', reason: 'INVALID_VIDEO: The movie header is too large' };
    }
    const moov = await this.storage.read(key, { start: moovBox.start, end: moovBox.start + moovBox.size });
    const seconds = mp4DurationSeconds(moov);
    if (seconds > MAX_VIDEO_SECONDS) {
      return { status: 'REJECTED', reason: `DURATION_EXCEEDED: Videos may be at most ${MAX_VIDEO_SECONDS} seconds` };
    }
    const cleanMoov = neutralizeMp4Metadata(moov);
    const hash = createHash('sha256');
    for await (const chunk of this.storage.createReadStream(key)) hash.update(chunk as Buffer);
    const derivative = derivativeObjectKey(row.id, DERIVATIVE_EXT[detected.mime]);
    await this.storage.write(derivative, this.composeVideo(key, boxes, cleanMoov));
    return {
      status: 'APPROVED',
      approvedObjectKey: derivative,
      durationSeconds: Math.max(1, Math.ceil(seconds)),
      sha256: hash.digest('hex'),
    };
  }

  /** Same box layout and sizes as the original (so media offsets stay valid), with metadata boxes blanked. */
  private async *composeVideo(key: string, boxes: Mp4Box[], cleanMoov: Buffer): AsyncGenerator<Buffer> {
    for (const box of boxes) {
      if (box.type === 'moov') {
        yield cleanMoov;
      } else if (isMp4MetadataBox(box.type)) {
        yield freeBoxHeader(box);
        let remaining = box.size - box.headerSize;
        while (remaining > 0) {
          const n = Math.min(remaining, 64 * 1024);
          yield Buffer.alloc(n);
          remaining -= n;
        }
      } else {
        for await (const chunk of this.storage.createReadStream(key, { start: box.start, end: box.start + box.size })) {
          yield chunk as Buffer;
        }
      }
    }
  }
}
