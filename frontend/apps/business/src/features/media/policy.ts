// What the media API accepts (mirror of backend/src/features/media/media.policy.ts) and how its refusals read in the
// UI. Checked in the browser first so a wrong file never starts an upload; the server checks the real bytes again.
import { isApiError } from '@liwa/api-client';

export type UploadKind = 'IMAGE' | 'VIDEO';

export const MEDIA_LIMITS = {
  IMAGE: { types: ['image/jpeg', 'image/png', 'image/webp'] as readonly string[], maxBytes: 10 * 1024 * 1024 },
  VIDEO: { types: ['video/mp4', 'video/quicktime'] as readonly string[], maxBytes: 100 * 1024 * 1024 },
} as const;

export const VIDEO_MAX_SECONDS = 60;

/** `accept` attribute for a file input. No `capture`: the phone then offers the camera or the gallery. */
export function acceptFor(kinds: readonly UploadKind[]): string {
  return kinds.flatMap((k) => MEDIA_LIMITS[k].types).join(',');
}

/** Problems a person can act on; each has a sentence in copy.ts `problem.*`. */
export type MediaProblem =
  | 'type'
  | 'tooLarge'
  | 'tooLong'
  | 'notPhoto'
  | 'badVideo'
  | 'dimensions'
  | 'unfinished'
  | 'offline'
  | 'permission'
  | 'rateLimited'
  | 'closed'
  | 'slow'
  | 'attach'
  | 'generic';

/** Which file kind this is, or the reason it can't be uploaded (HEIC and unknown types → 'type'). */
export function classifyFile(file: File, kinds: readonly UploadKind[]): { kind: UploadKind } | { problem: MediaProblem } {
  const kind = kinds.find((k) => MEDIA_LIMITS[k].types.includes(file.type));
  if (!kind) return { problem: 'type' };
  if (file.size <= 0) return { problem: 'notPhoto' };
  if (file.size > MEDIA_LIMITS[kind].maxBytes) return { problem: 'tooLarge' };
  return { kind };
}

/** The server's `reason` ("UNRECOGNIZED_CONTENT: …") on a REJECTED / QUARANTINED asset. */
export function problemForReason(reason: string | undefined, kind: UploadKind): MediaProblem {
  const code = (reason ?? '').split(':')[0].trim();
  switch (code) {
    case 'FILE_TOO_LARGE':
      return 'tooLarge';
    case 'DURATION_EXCEEDED':
      return 'tooLong';
    case 'DIMENSIONS_OUT_OF_RANGE':
      return 'dimensions';
    case 'INVALID_VIDEO':
    case 'UNSUPPORTED_VIDEO':
      return 'badVideo';
    case 'UNRECOGNIZED_CONTENT':
    case 'CONTENT_TYPE_MISMATCH':
    case 'INVALID_IMAGE':
    case 'UNSUPPORTED_IMAGE':
      return kind === 'VIDEO' ? 'badVideo' : 'notPhoto';
    case 'SIZE_MISMATCH':
    case 'UPLOAD_EXPIRED':
    case 'PROCESSING_FAILED':
    default:
      return 'unfinished';
  }
}

/** Problems where "Try again" starts the whole upload again (the same file may well work the second time). */
export function restartable(problem: MediaProblem): boolean {
  return problem === 'unfinished' || problem === 'rateLimited' || problem === 'generic';
}

/** An API or transport failure during intent / PUT / complete / status. */
export function problemForError(err: unknown): MediaProblem {
  if (!isApiError(err)) return 'generic';
  if (err.status === 0) return 'offline';
  switch (err.code) {
    case 'UNSUPPORTED_MEDIA_TYPE':
      return 'type';
    case 'FILE_TOO_LARGE':
    case 'PAYLOAD_TOO_LARGE':
      return 'tooLarge';
    case 'PERMISSION_DENIED':
      return 'permission';
    case 'RATE_LIMITED':
      return 'rateLimited';
    case 'BUSINESS_NOT_OPERATIONAL':
      return 'closed';
    case 'UPLOAD_MISSING':
    case 'MEDIA_LINK_EXPIRED':
    case 'MEDIA_SIGNATURE_INVALID':
    case 'UPLOAD_CLOSED':
      return 'unfinished';
    default:
      return err.status === 413 ? 'tooLarge' : err.status === 415 ? 'type' : 'generic';
  }
}
