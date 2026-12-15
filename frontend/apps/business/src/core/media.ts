'use client';

// Media upload TRANSPORT only (intent → PUT bytes → complete → poll while PROCESSING). The upload UI, resizing and
// the per-file state machine live in features/media (catalog area); profile documents use this directly.
//   const asset = await uploadMedia({ file, kind: 'DOCUMENT', businessId, regionId });
//   asset.status === 'APPROVED' → attach asset.id; 'REJECTED' | 'QUARANTINED' → show asset.reason.
import type { LocalizedText, MediaAsset, UploadIntent } from '@liwa/api-client';
import { uploadToIntent } from '@liwa/api-client';
import { api, newIdempotencyKey } from './api';

export type MediaKind = 'IMAGE' | 'VIDEO' | 'DOCUMENT';
export type UploadPhase = 'uploading' | 'checking';

/** What the API accepts (other types answer 422 UNSUPPORTED_MEDIA_TYPE). */
export const MEDIA_TYPES: Record<MediaKind, readonly string[]> = {
  IMAGE: ['image/jpeg', 'image/png', 'image/webp'],
  DOCUMENT: ['application/pdf', 'image/jpeg', 'image/png'],
  VIDEO: ['video/mp4'],
};

/** Largest file per kind, in bytes (10 MB for images and documents). */
export const MEDIA_MAX_BYTES: Record<MediaKind, number> = {
  IMAGE: 10 * 1024 * 1024,
  DOCUMENT: 10 * 1024 * 1024,
  VIDEO: 100 * 1024 * 1024,
};

export interface UploadMediaInput {
  file: File;
  kind: MediaKind;
  businessId: string;
  /** Must be the business's region (422 REGION_MISMATCH otherwise). */
  regionId: string;
  altText?: LocalizedText;
  signal?: AbortSignal;
  /** Progress words for the UI: bytes going up, then the server checking the file. */
  onPhase?: (phase: UploadPhase) => void;
}

const POLL_EVERY_MS = 1500;
const POLL_FOR_MS = 30_000;

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
      },
      { once: true },
    );
  });
}

/**
 * Upload one file and return the asset once the server has checked it (APPROVED, REJECTED or QUARANTINED; still
 * PROCESSING after 30 s is returned as is). Throws ApiError for refused intents (type, size, permission) and transport
 * failures. Each call is one intent, so the Idempotency-Keys are generated here.
 */
export async function uploadMedia({ file, kind, businessId, regionId, altText, signal, onPhase }: UploadMediaInput): Promise<MediaAsset> {
  onPhase?.('uploading');
  const intent = (
    await api.post<{ data: UploadIntent }>(
      '/media/upload-intents',
      {
        businessId,
        regionId,
        kind,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        filename: file.name.slice(0, 255) || 'upload',
        ...(altText ? { altText } : {}),
      },
      { idempotencyKey: newIdempotencyKey(), signal },
    )
  ).data;
  await uploadToIntent(intent, file, { signal });
  onPhase?.('checking');
  let asset = (await api.post<{ data: MediaAsset }>(`/media/${intent.assetId}/complete`, undefined, { idempotencyKey: newIdempotencyKey(), signal })).data;
  const started = Date.now();
  while (asset.status === 'PROCESSING' && Date.now() - started < POLL_FOR_MS) {
    await wait(POLL_EVERY_MS, signal);
    asset = (await api.get<{ data: MediaAsset }>(`/media/${asset.id}`, { signal })).data;
  }
  return asset;
}

/** Client-side check before uploading: null when fine, else the reason code. */
export function checkFile(file: File, kind: MediaKind): 'type' | 'size' | null {
  if (!MEDIA_TYPES[kind].includes(file.type)) return 'type';
  if (file.size <= 0 || file.size > MEDIA_MAX_BYTES[kind]) return 'size';
  return null;
}
