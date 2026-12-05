export type MediaKind = 'IMAGE' | 'VIDEO' | 'DOCUMENT';
export type MediaStatus = 'PENDING_UPLOAD' | 'PROCESSING' | 'APPROVED' | 'REJECTED' | 'QUARANTINED';

const MiB = 1024 * 1024;

/**
 * Upload policy (14-SECURITY §7: 10 MB images, 60-second short video). Declared values are checked when the
 * intent is created and the actual bytes are checked again on completion; a declared type is never trusted.
 * Documents (verification evidence) are private forever: they never receive a public derivative.
 */
export const MEDIA_POLICY: Record<MediaKind, { mimes: readonly string[]; maxBytes: number }> = {
  IMAGE: { mimes: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 10 * MiB },
  VIDEO: { mimes: ['video/mp4', 'video/quicktime'], maxBytes: 100 * MiB },
  DOCUMENT: { mimes: ['application/pdf', 'image/jpeg', 'image/png'], maxBytes: 10 * MiB },
};

export const MAX_VIDEO_SECONDS = 60;
export const MAX_IMAGE_SIDE = 12_000;
export const MAX_IMAGE_PIXELS = 40_000_000;
/** moov boxes larger than this are refused (they are read into memory for inspection). */
export const MAX_MP4_MOVIE_HEADER_BYTES = 16 * MiB;

export const UPLOAD_INTENT_TTL_SECONDS = 15 * 60;
export const PRIVATE_LINK_TTL_SECONDS = 5 * 60;
/** Abandoned intents are closed (and any staged bytes deleted) this long after the upload URL expired. */
export const ABANDONED_UPLOAD_GRACE_SECONDS = 60 * 60;

export const MAX_PROCESSING_ATTEMPTS = 5;
/** Backoff before retry n (1-based) of a failed processing run. */
export function processingBackoffSeconds(attempt: number): number {
  return Math.min(3600, 30 * 2 ** Math.max(0, attempt - 1));
}

export const DERIVATIVE_EXT: Record<string, 'jpg' | 'png' | 'webp' | 'mp4' | 'mov'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
};
