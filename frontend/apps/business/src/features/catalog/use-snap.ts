'use client';

// "Snap to add": one product photo → upload → Claude reads it → the Add-product form is filled, every field still
// editable. The photo is uploaded once: the server reads the stored upload (metadata stripped) and the same asset
// is attached to the product when the shop saves. Without writing help the photo is still uploaded and attached.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MediaAsset } from '@liwa/api-client';
import { errorCode, isApiError, newIdempotencyKey } from '@/core/api';
import { neutralFilename, prepareImage } from '../media/prepare';
import { completeUpload, createUploadIntent, getMediaAsset, putWithProgress } from '../media/transport';
import { markAiDraftsOff } from './ai-availability';
import { createPhotoDraft, type PhotoDraft } from './catalog-api';

/** uploading → reading → filled | unread; `attached` when writing help is off; `failed` when the photo didn't upload. */
export type SnapStage = 'idle' | 'uploading' | 'reading' | 'filled' | 'unread' | 'attached' | 'failed';

export interface Snap {
  stage: SnapStage;
  previewUrl: string | null;
  /** Upload progress 0..1 (uploading stage). */
  progress: number;
  pick: (file: File) => void;
  /** Read the same photo again (after `unread`). */
  retry: () => void;
  clear: () => void;
  /** Waits until the photo is approved and returns its id, or null when it can't be attached (yet). */
  attachableId: (timeoutMs?: number) => Promise<string | null>;
}

interface Options {
  businessId: string;
  regionId: string;
  aiOn: boolean;
  onDraft: (draft: PhotoDraft) => void;
}

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];
const POLL_EVERY_MS = 1500;
const POLL_FOR_MS = 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useSnap({ businessId, regionId, aiOn, onDraft }: Options): Snap {
  const [stage, setStage] = useState<SnapStage>('idle');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const run = useRef<AbortController | null>(null);
  const assetId = useRef<string | null>(null);
  const approval = useRef<Promise<MediaAsset | null> | null>(null);
  const onDraftRef = useRef(onDraft);
  useEffect(() => {
    onDraftRef.current = onDraft;
  }, [onDraft]);

  // Drop the preview URL when it changes or the sheet closes; stop any upload in flight.
  useEffect(() => () => void (previewUrl && URL.revokeObjectURL(previewUrl)), [previewUrl]);
  useEffect(() => () => run.current?.abort(), []);

  const read = useCallback(
    async (id: string, signal: AbortSignal) => {
      if (!aiOn) {
        setStage('attached');
        return;
      }
      setStage('reading');
      try {
        const draft = await createPhotoDraft(businessId, id, newIdempotencyKey(), signal);
        if (signal.aborted) return;
        if (draft.recognized) onDraftRef.current(draft);
        setStage(draft.recognized ? 'filled' : 'unread');
      } catch (err) {
        if (signal.aborted) return;
        if (isApiError(err) && errorCode(err) === 'AI_DRAFTS_UNAVAILABLE') {
          markAiDraftsOff();
          setStage('attached');
          return;
        }
        setStage('unread');
      }
    },
    [aiOn, businessId],
  );

  const pick = useCallback(
    (file: File) => {
      run.current?.abort();
      const ctrl = new AbortController();
      run.current = ctrl;
      const { signal } = ctrl;
      assetId.current = null;
      approval.current = null;
      setPreviewUrl(URL.createObjectURL(file));
      setProgress(0);
      setStage('uploading');

      void (async () => {
        try {
          const body = await prepareImage(file);
          const mimeType = body.type || file.type;
          if (!ACCEPTED.includes(mimeType)) throw new Error('type');
          const intent = await createUploadIntent(
            { businessId, regionId, kind: 'IMAGE', mimeType, sizeBytes: body.size, filename: neutralFilename('product', mimeType) },
            newIdempotencyKey(),
            signal,
          );
          await putWithProgress(intent, body, setProgress, signal);
          const done = await completeUpload(intent.assetId, newIdempotencyKey(), signal);
          if (done.status === 'REJECTED' || done.status === 'QUARANTINED') throw new Error('rejected');
          assetId.current = done.id;
          // The server finishes its checks in the background; the save waits for it only if it must.
          approval.current = (async () => {
            let asset = done;
            const started = Date.now();
            while (asset.status === 'PROCESSING' && Date.now() - started < POLL_FOR_MS && !signal.aborted) {
              await sleep(POLL_EVERY_MS);
              asset = await getMediaAsset(asset.id, signal);
            }
            return asset;
          })().catch(() => null);
          await read(done.id, signal);
        } catch {
          if (!signal.aborted) setStage('failed');
        }
      })();
    },
    [businessId, regionId, read],
  );

  const retry = useCallback(() => {
    const id = assetId.current;
    if (id && run.current) void read(id, run.current.signal);
  }, [read]);

  const clear = useCallback(() => {
    run.current?.abort();
    run.current = null;
    assetId.current = null;
    approval.current = null;
    setPreviewUrl(null);
    setStage('idle');
  }, []);

  const attachableId = useCallback(async (timeoutMs = 20_000) => {
    const id = assetId.current;
    const pending = approval.current;
    if (!id || !pending) return null;
    const asset = await Promise.race([pending, sleep(timeoutMs).then(() => null)]);
    return asset?.status === 'APPROVED' ? id : null;
  }, []);

  return { stage, previewUrl, progress, pick, retry, clear, attachableId };
}
