// Media API calls of the uploader, with upload progress (core/media.ts is the plain transport without progress).
// The signed upload URL authorizes the PUT by itself: it is kept in memory only for the upload and is never logged,
// stored, shown or sent anywhere else (FE-011).
import type { MediaAsset, UploadIntent } from '@liwa/api-client';
import { ApiError, api } from '@/core/api';
import type { UploadKind } from './policy';

export interface IntentInput {
  businessId: string;
  regionId: string;
  kind: UploadKind;
  mimeType: string;
  sizeBytes: number;
  filename: string;
}

export async function createUploadIntent(input: IntentInput, idempotencyKey: string, signal: AbortSignal): Promise<UploadIntent> {
  return (await api.post<{ data: UploadIntent }>('/media/upload-intents', input, { idempotencyKey, signal })).data;
}

export async function completeUpload(assetId: string, idempotencyKey: string, signal: AbortSignal): Promise<MediaAsset> {
  return (await api.post<{ data: MediaAsset }>(`/media/${encodeURIComponent(assetId)}/complete`, undefined, { idempotencyKey, signal })).data;
}

export async function getMediaAsset(assetId: string, signal: AbortSignal): Promise<MediaAsset> {
  return (await api.get<{ data: MediaAsset }>(`/media/${encodeURIComponent(assetId)}`, { signal })).data;
}

/**
 * The API answers with an absolute URL (`PUBLIC_API_BASE_URL`). When it points at `/v1/...`, send it to the current
 * origin instead: behind the edge proxy that is the same server, and on `next dev` the `/v1` rewrite forwards it, so
 * the upload works from localhost and from a LAN address alike (no cross-origin preflight).
 */
export function sameOriginUploadUrl(uploadUrl: string): string {
  if (typeof location === 'undefined') return uploadUrl;
  try {
    const u = new URL(uploadUrl, location.href);
    return u.pathname.startsWith('/v1/') ? `${u.pathname}${u.search}` : uploadUrl;
  } catch {
    return uploadUrl;
  }
}

/** PUT the bytes with progress (0..1). Rejects with ApiError (status 0 = no answer) or an AbortError. */
export function putWithProgress(
  intent: UploadIntent,
  body: Blob,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const done = () => signal.removeEventListener('abort', onAbort);

    xhr.open('PUT', sameOriginUploadUrl(intent.uploadUrl));
    xhr.withCredentials = false;
    const headers = { ...(intent.requiredHeaders ?? {}) };
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type') && body.type) headers['Content-Type'] = body.type;
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total));
    };
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1);
        resolve();
        return;
      }
      let code = `HTTP_${xhr.status}`;
      let message = `Upload failed (${xhr.status})`;
      let requestId: string | undefined;
      try {
        const j = JSON.parse(xhr.responseText) as { error?: { code?: string; message?: string; requestId?: string } };
        code = j.error?.code ?? code;
        message = j.error?.message ?? message;
        requestId = j.error?.requestId;
      } catch {
        // Not JSON: keep the HTTP status.
      }
      reject(new ApiError(xhr.status, code, message, { requestId }));
    };
    xhr.onerror = () => {
      done();
      reject(new ApiError(0, 'NETWORK_ERROR', 'Liwa could not be reached. Check your connection and try again.'));
    };
    xhr.ontimeout = xhr.onerror;
    xhr.onabort = () => {
      done();
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    xhr.send(body);
  });
}
