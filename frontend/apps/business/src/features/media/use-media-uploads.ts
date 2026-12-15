'use client';

// Per-file upload state machine (biz-catalog §2.6, §4.3; FE-011):
//   queued → preparing (resize / video length) → uploading N% → checking (complete) → processing (video, polled)
//   → attaching (the caller links the asset, one at a time) → gone from the list (the caller now shows the server copy)
//   or failed (a reason the person can act on, with "Try again" when trying again can help).
// At most 2 files move at once. Each step keeps its Idempotency-Key, so "Try again" after a network failure resumes
// where it stopped and replays instead of duplicating. Nothing here is optimistic: only an APPROVED asset from the
// server is handed to `onReady`; processing, rejected and quarantined files never look published.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaAsset, UploadIntent } from '@liwa/api-client';
import { isAbortError, isApiError, newIdempotencyKey } from '@/core/api';
import { classifyFile, problemForError, problemForReason, restartable, VIDEO_MAX_SECONDS, type MediaProblem, type UploadKind } from './policy';
import { neutralFilename, prepareImage, readVideoDuration } from './prepare';
import { completeUpload, createUploadIntent, getMediaAsset, putWithProgress } from './transport';

export type UploadPhase = 'queued' | 'preparing' | 'uploading' | 'checking' | 'processing' | 'attaching' | 'failed';

/** An approved asset, ready to attach (`url` is the public derivative). */
export interface UploadedAsset {
  id: string;
  kind: UploadKind;
  url: string;
}

export interface UploadJob {
  id: string;
  kind: UploadKind | null;
  /** Local preview of an image (object URL), labelled "Not saved yet" until the server copy replaces it. */
  previewUrl: string | null;
  phase: UploadPhase;
  /** 0..1 while uploading. */
  progress: number;
  problem: MediaProblem | null;
  retryAfterSeconds?: number;
  /** "Try again" can help (network, a slow check, a failed attach, an interrupted upload). */
  canRetry: boolean;
}

export interface MediaUploadsOptions {
  businessId: string;
  /** Must be the business's region (the API answers 422 REGION_MISMATCH otherwise). */
  regionId: string;
  kinds: readonly UploadKind[];
  /** Neutral file-name prefix sent to the API: 'product' → "product-photo.jpg". */
  purpose: string;
  /** Called once per approved asset, one call at a time. Throw to show "uploaded but not added yet" + Try again. */
  onReady: (asset: UploadedAsset) => Promise<void> | void;
  /** Files moving at the same time (default 2). */
  maxParallel?: number;
}

export interface MediaUploads {
  jobs: UploadJob[];
  /** Start uploading these files (wrong type or size fails at once, without a request). */
  add: (files: readonly File[]) => void;
  retry: (jobId: string) => void;
  /** Stop and forget a file. */
  dismiss: (jobId: string) => void;
  /** Something is still moving (not failed). */
  busy: boolean;
}

interface Internal {
  file: File;
  kind: UploadKind | null;
  blob: Blob | null;
  intent: UploadIntent | null;
  intentKey: string;
  completeKey: string;
  uploaded: boolean;
  asset: MediaAsset | null;
  /** One silent new link after an expired or invalid upload URL. */
  renewed: boolean;
  /** One silent second PUT after UPLOAD_MISSING. */
  reput: boolean;
  controller: AbortController | null;
  previewUrl: string | null;
}

const POLL_EVERY_MS = 4000;
const POLL_FOR_MS = 180_000;

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      },
      { once: true },
    );
  });
}

/** Start over from a new link (keeps the prepared bytes). */
function restartFromIntent(st: Internal) {
  st.intent = null;
  st.uploaded = false;
  st.asset = null;
  st.renewed = false;
  st.reput = false;
  st.intentKey = newIdempotencyKey();
  st.completeKey = newIdempotencyKey();
}

export function useMediaUploads(options: MediaUploadsOptions): MediaUploads {
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const internals = useRef(new Map<string, Internal>());
  const queue = useRef<string[]>([]);
  const running = useRef(0);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const opts = useRef(options);
  const pumpRef = useRef<() => void>(() => {});

  useEffect(() => {
    opts.current = options;
  });

  const patch = useCallback((id: string, next: Partial<UploadJob>) => {
    setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...next } : j)));
  }, []);

  const dismiss = useCallback((id: string) => {
    const st = internals.current.get(id);
    if (st) {
      st.controller?.abort();
      if (st.previewUrl) URL.revokeObjectURL(st.previewUrl);
      internals.current.delete(id);
    }
    queue.current = queue.current.filter((x) => x !== id);
    setJobs((list) => list.filter((j) => j.id !== id));
  }, []);

  const run = useCallback(
    async (id: string) => {
      const st = internals.current.get(id);
      if (!st || !st.kind) {
        running.current = Math.max(0, running.current - 1);
        pumpRef.current();
        return;
      }
      const kind = st.kind;
      const controller = new AbortController();
      st.controller = controller;
      const { signal } = controller;
      const fail = (problem: MediaProblem, canRetry: boolean, retryAfterSeconds?: number) =>
        patch(id, { phase: 'failed', problem, canRetry, retryAfterSeconds });

      try {
        const { businessId, regionId, purpose } = opts.current;

        // 1. Prepare: resize images, check the video length.
        if (!st.blob) {
          patch(id, { phase: 'preparing', problem: null });
          if (kind === 'IMAGE') {
            st.blob = await prepareImage(st.file);
          } else {
            const seconds = await readVideoDuration(st.file);
            if (seconds !== null && seconds > VIDEO_MAX_SECONDS + 0.5) {
              fail('tooLong', false);
              return;
            }
            st.blob = st.file;
          }
          if (signal.aborted) return;
        }
        const blob = st.blob;
        const mimeType = blob.type || st.file.type;

        // 2–4. Intent → PUT → complete (with one silent recovery each for an expired link and a missing upload).
        for (let guard = 0; !st.asset && guard < 4; guard++) {
          if (!st.intent || Date.parse(st.intent.expiresAt) - Date.now() < 30_000) {
            if (st.intent) restartFromIntent(st);
            patch(id, { phase: 'uploading', progress: 0, problem: null });
            st.intent = await createUploadIntent(
              { businessId, regionId, kind, mimeType, sizeBytes: blob.size, filename: neutralFilename(purpose, mimeType) },
              st.intentKey,
              signal,
            );
          }
          const intent = st.intent;
          if (!st.uploaded) {
            patch(id, { phase: 'uploading', problem: null });
            try {
              await putWithProgress(intent, blob, (fraction) => patch(id, { progress: fraction }), signal);
              st.uploaded = true;
            } catch (err) {
              const code = isApiError(err) ? err.code : '';
              if (code === 'UPLOAD_CLOSED') {
                st.uploaded = true; // already uploaded once: complete will tell the state
              } else if ((code === 'MEDIA_LINK_EXPIRED' || code === 'MEDIA_SIGNATURE_INVALID') && !st.renewed) {
                restartFromIntent(st);
                st.renewed = true;
                continue;
              } else {
                throw err;
              }
            }
          }
          patch(id, { phase: 'checking', progress: 1, problem: null });
          try {
            st.asset = await completeUpload(intent.assetId, st.completeKey, signal);
          } catch (err) {
            if (isApiError(err) && err.code === 'UPLOAD_MISSING' && !st.reput) {
              st.reput = true;
              st.uploaded = false;
              continue;
            }
            throw err;
          }
        }
        if (!st.asset) {
          restartFromIntent(st);
          fail('unfinished', true);
          return;
        }

        // 5. Videos are checked by a worker: poll until a final state.
        const started = Date.now();
        while (st.asset.status === 'PROCESSING' || st.asset.status === 'PENDING_UPLOAD') {
          if (Date.now() - started > POLL_FOR_MS) {
            fail('slow', true);
            return;
          }
          patch(id, { phase: 'processing', problem: null });
          await wait(POLL_EVERY_MS, signal);
          st.asset = await getMediaAsset(st.asset.id, signal);
        }

        if (st.asset.status !== 'APPROVED' || !st.asset.publicUrl) {
          const problem = problemForReason(st.asset.reason, kind);
          const again = restartable(problem);
          if (again) restartFromIntent(st);
          fail(problem, again);
          return;
        }

        // 6. Attach (serialized across files so each PATCH uses the latest version).
        patch(id, { phase: 'attaching', problem: null });
        const ready: UploadedAsset = { id: st.asset.id, kind, url: st.asset.publicUrl };
        const attach = chain.current.then(() => opts.current.onReady(ready));
        chain.current = attach.catch(() => undefined);
        try {
          await attach;
        } catch {
          fail('attach', true);
          return;
        }
        dismiss(id);
      } catch (err) {
        if (signal.aborted || isAbortError(err)) return;
        const problem = problemForError(err);
        // Network failures resume from the same step with the same keys; refusals start over from a new link.
        if (problem !== 'offline' && restartable(problem)) restartFromIntent(st);
        fail(problem, problem === 'offline' || restartable(problem), isApiError(err) ? err.retryAfterSeconds : undefined);
      } finally {
        if (st.controller === controller) st.controller = null;
        running.current = Math.max(0, running.current - 1);
        pumpRef.current();
      }
    },
    [patch, dismiss],
  );

  const pump = useCallback(() => {
    const max = opts.current.maxParallel ?? 2;
    while (running.current < max && queue.current.length > 0) {
      const next = queue.current.shift()!;
      if (!internals.current.has(next)) continue;
      running.current += 1;
      void run(next);
    }
  }, [run]);

  useEffect(() => {
    pumpRef.current = pump;
  }, [pump]);

  const add = useCallback(
    (files: readonly File[]) => {
      const kinds = opts.current.kinds;
      const created: UploadJob[] = [];
      for (const file of files) {
        const id = newIdempotencyKey();
        const checked = classifyFile(file, kinds);
        const kind = 'kind' in checked ? checked.kind : null;
        const previewUrl = kind === 'IMAGE' ? URL.createObjectURL(file) : null;
        internals.current.set(id, {
          file,
          kind,
          blob: null,
          intent: null,
          intentKey: newIdempotencyKey(),
          completeKey: newIdempotencyKey(),
          uploaded: false,
          asset: null,
          renewed: false,
          reput: false,
          controller: null,
          previewUrl,
        });
        if ('problem' in checked) {
          created.push({ id, kind, previewUrl, phase: 'failed', progress: 0, problem: checked.problem, canRetry: false });
        } else {
          created.push({ id, kind, previewUrl, phase: 'queued', progress: 0, problem: null, canRetry: false });
          queue.current.push(id);
        }
      }
      setJobs((list) => [...list, ...created]);
      pump();
    },
    [pump],
  );

  const retry = useCallback(
    (id: string) => {
      if (!internals.current.has(id) || queue.current.includes(id)) return;
      patch(id, { phase: 'queued', problem: null, canRetry: false, retryAfterSeconds: undefined });
      queue.current.push(id);
      pump();
    },
    [patch, pump],
  );

  // Leaving the page stops every upload and frees the previews.
  useEffect(() => {
    const map = internals.current;
    return () => {
      for (const st of map.values()) {
        st.controller?.abort();
        if (st.previewUrl) URL.revokeObjectURL(st.previewUrl);
      }
      map.clear();
      queue.current = [];
    };
  }, []);

  const busy = jobs.some((j) => j.phase !== 'failed');

  // Closing the tab mid-upload loses the file (there is no "my uploads" list yet): ask first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  return { jobs, add, retry, dismiss, busy };
}
