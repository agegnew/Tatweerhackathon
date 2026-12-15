'use client';

// Is writing help available? Hidden when: GET /v1/features says aiDrafts:false (when that endpoint exists), or a
// content-drafts call answered 503 AI_DRAFTS_UNAVAILABLE in this tab session (sessionStorage liwa.biz.aiDrafts=off).
// Unknown means show: the first 503 then hides it. Manual editing never depends on it.
import { useSyncExternalStore } from 'react';
import { readBiz, writeBiz } from '@/core/storage';
import { fetchFeatures } from './catalog-api';

const KEY = 'aiDrafts';
let off: boolean | null = null;
let checked = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function snapshot(): boolean {
  if (off === null) off = readBiz(KEY, 'session') === 'off';
  return off;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!checked) {
    checked = true;
    void fetchFeatures().then((flags) => {
      if (flags?.aiDrafts === false && !snapshot()) {
        off = true;
        emit();
      }
    });
  }
  return () => listeners.delete(listener);
}

/** Remember for this session that the server has writing help switched off. */
export function markAiDraftsOff(): void {
  writeBiz(KEY, 'off', 'session');
  if (off !== true) {
    off = true;
    emit();
  }
}

/** True when the AI buttons may be shown (hidden during server render to avoid a flash). */
export function useAiDraftsOn(): boolean {
  const isOff = useSyncExternalStore(subscribe, snapshot, () => true);
  return !isOff;
}
