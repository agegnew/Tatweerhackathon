'use client';

// Is AI writing help available for posts? Hidden when GET /v1/features says `aiDrafts: false` (A10, when the route
// exists) or when a content-drafts call answered 503 in this tab session. Shares the session flag with the catalog's
// writing help (`liwa.biz.aiDrafts` = off), so one "switched off" answer hides both. Manual writing never depends on it.
import { useSyncExternalStore } from 'react';
import { api } from '@/core/api';
import { readBiz, writeBiz } from '@/core/storage';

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
    api
      .get<{ data?: { aiDrafts?: boolean } }>('/features', { quiet: true, timeoutMs: 8000 })
      .then((r) => {
        if (r.data?.aiDrafts === false && !snapshot()) {
          off = true;
          emit();
        }
      })
      .catch(() => {
        // Older API without /features: the first 503 decides.
      });
  }
  return () => listeners.delete(listener);
}

export function markAiDraftsOff(): void {
  writeBiz(KEY, 'off', 'session');
  if (off !== true) {
    off = true;
    emit();
  }
}

/** True when the "Write it for me" button may be shown (hidden on the server render). */
export function useAiDraftsOn(): boolean {
  return !useSyncExternalStore(subscribe, snapshot, () => true);
}
