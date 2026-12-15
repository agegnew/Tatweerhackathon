// The two AI calls (Ask Liwa chat and the Plan my day assistant), with one client timeout and one error vocabulary.
// Rules from docs/AI-GUIDE.md: the visitor's words are sent verbatim, only the visible reply text goes back as history
// (never the cards), at most 12 messages that start and end with the visitor, and never an automatic retry.
import { api, ApiError } from '@/core/api';
import type { GuideChatBody, GuideLocale, GuideMessage, GuideReply, RouteAssistantBody, RouteAssistantResult } from './types';

/** The server gives the model 75 s; the client waits a little longer before it gives up. */
export const AI_TIMEOUT_MS = 90_000;

/** At most 12 messages, starting and ending with the visitor: with strict alternation that is the last 11. */
const MAX_MESSAGES = 11;
const MAX_TEXT = 2000;

export type AiFailure =
  | 'invalid' // 400: a client bug (history shape, empty text)
  | 'session' // 401/403 after api.ts refreshed CSRF once
  | 'declined' // 422 AI_GUIDE_DECLINED: the model refused outright
  | 'no-places' // 422 GUIDE_NO_PLACES: nothing on the map yet
  | 'rate-limited' // 429
  | 'unavailable' // 503 AI_GUIDE_UNAVAILABLE: off, busy, daily cap or provider failure
  | 'server' // any other 5xx
  | 'timeout' // no answer within AI_TIMEOUT_MS
  | 'network' // no answer at all
  | 'aborted' // the visitor cancelled (New chat, Plan without AI, leaving the page)
  | 'other';

export class AiCallError extends Error {
  readonly failure: AiFailure;
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;

  constructor(failure: AiFailure, cause?: unknown) {
    super(failure, { cause });
    this.name = 'AiCallError';
    this.failure = failure;
    this.status = cause instanceof ApiError ? cause.status : 0;
    this.code = cause instanceof ApiError ? cause.code : failure.toUpperCase();
    const retry = cause instanceof ApiError ? cause.retryAfterSeconds : undefined;
    this.retryAfterSeconds = typeof retry === 'number' && Number.isFinite(retry) ? Math.max(1, Math.ceil(retry)) : undefined;
  }

  /** Only a real "guide unavailable" answer pauses the AI entry points for a while (not a proxy hiccup). */
  get marksDown(): boolean {
    return this.failure === 'unavailable';
  }
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/** Maps any failure of an AI call to one word the UI can act on (spec §3.8). */
export function classify(err: unknown, timedOut: boolean): AiFailure {
  if (isAbort(err)) return timedOut ? 'timeout' : 'aborted';
  if (err instanceof ApiError) {
    if (err.status === 0) return 'network';
    if (err.status === 400) return 'invalid';
    if (err.status === 401 || err.status === 403) return 'session';
    if (err.status === 422 && err.code === 'AI_GUIDE_DECLINED') return 'declined';
    if (err.status === 422 && err.code === 'GUIDE_NO_PLACES') return 'no-places';
    if (err.status === 429) return 'rate-limited';
    if (err.status === 503 && err.code === 'AI_GUIDE_UNAVAILABLE') return 'unavailable';
    if (err.status >= 500) return 'server';
    return 'other';
  }
  // fetch() rejects with a TypeError when the network fails.
  if (err instanceof TypeError) return 'network';
  return 'other';
}

async function callAi<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, AI_TIMEOUT_MS);
  const forward = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', forward, { once: true });
  try {
    const res = await api.post<{ data: T }>(path, body, { signal: controller.signal });
    return res.data;
  } catch (err) {
    throw new AiCallError(classify(err, timedOut), err);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

/** `POST /v1/guide/messages`: CSRF, no Idempotency-Key, `Cache-Control: no-store`. */
export function askGuide(body: GuideChatBody, opts: { signal?: AbortSignal } = {}): Promise<GuideReply> {
  return callAi<GuideReply>('/guide/messages', body, opts.signal);
}

/** `POST /v1/routes/assistant`. `startsAt`/`travelMode` are left out on purpose: the model reads them from the prompt. */
export function planWithAssistant(body: RouteAssistantBody, opts: { signal?: AbortSignal } = {}): Promise<RouteAssistantResult> {
  return callAi<RouteAssistantResult>('/routes/assistant', body, opts.signal);
}

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;
const LATIN = /[A-Za-z]/;

/** The language the visitor wrote in: Arabic script wins, Latin letters mean English, anything else keeps the app's. */
export function detectLocale(text: string, fallback: GuideLocale): GuideLocale {
  if (ARABIC.test(text)) return 'ar';
  if (LATIN.test(text)) return 'en';
  return fallback;
}

/**
 * The history the API accepts: non-empty texts (≤ 2000), strictly alternating, starting and ending with the visitor,
 * at most 11 messages (oldest pairs dropped first). A message that repeats the previous role replaces it.
 */
export function trimConversation(messages: readonly GuideMessage[]): GuideMessage[] {
  const out: GuideMessage[] = [];
  for (const m of messages) {
    const text = m.text.trim().slice(0, MAX_TEXT);
    if (!text) continue;
    if (out.length && out[out.length - 1].role === m.role) out.pop();
    out.push({ role: m.role, text });
  }
  while (out.length && out[out.length - 1].role !== 'user') out.pop();
  while (out.length > MAX_MESSAGES) out.splice(0, 2);
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}
