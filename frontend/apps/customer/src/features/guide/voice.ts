'use client';

// Talk to Liwa. Speech in: the browser's Web Speech API. Speech out: Fish Audio ONLY (GET /v1/voice/speech).
// Owner rule: the browser's default voice is never used. If Fish Audio is slow or fails, the reply stays as text,
// silently. Latency: the first sentence streams straight into the <audio> element; the next ones are prefetched
// while the current one plays. While an answer is being prepared, a short cue ("One moment.", static files recorded in
// the same Fish voice) plays at once, so the visitor never waits in silence.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from '@/core/api';

export type VoiceLang = 'en' | 'ar';
export type SpeakState = { status: 'idle' } | { status: 'loading'; id: string } | { status: 'playing'; id: string; chunk: number };

/** Fish Audio must start within this time, or the reply stays silent (text only). */
const START_TIMEOUT_MS = 15_000;
const FIRST_CHUNK_MAX = 140;
const CHUNK_MAX = 260;
const MAX_CHUNKS = 8;

// ---------- Feature switch ----------

let featurePromise: Promise<boolean> | null = null;
function loadVoiceFeature(): Promise<boolean> {
  featurePromise ??= api
    .get<{ data?: { voice?: unknown } }>('/features')
    .then((res) => res?.data?.voice === true)
    .catch(() => false);
  return featurePromise;
}

/** True when the server can speak (Fish Audio configured). Until known: false, so nothing flashes. */
export function useVoiceAvailable(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void loadVoiceFeature().then((v) => {
      if (live) setOn(v);
    });
    return () => {
      live = false;
    };
  }, []);
  return on;
}

// ---------- Text → chunks ----------

/** Sentence-sized pieces: a short first one (starts fast), then up to CHUNK_MAX characters each (at most `max`). */
export function chunkText(text: string, max = MAX_CHUNKS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?؟。\n]+[.!?؟。]*\s*/g) ?? [clean];
  const out: string[] = [];
  let cur = '';
  for (const raw of sentences) {
    const s = raw.trim();
    if (!s) continue;
    const limit = out.length === 0 ? FIRST_CHUNK_MAX : CHUNK_MAX;
    if (!cur) cur = s;
    else if (cur.length + 1 + s.length <= limit) cur = `${cur} ${s}`;
    else {
      out.push(cur);
      cur = s;
    }
    // A very long sentence is cut at a word boundary.
    while (cur.length > (out.length === 0 ? FIRST_CHUNK_MAX : CHUNK_MAX)) {
      const max = out.length === 0 ? FIRST_CHUNK_MAX : CHUNK_MAX;
      const cut = cur.lastIndexOf(' ', max);
      const at = cut > 40 ? cut : max;
      out.push(cur.slice(0, at).trim());
      cur = cur.slice(at).trim();
    }
  }
  if (cur) out.push(cur);
  return out.slice(0, max);
}

export function speechUrl(text: string, lang: VoiceLang): string {
  return `/v1/voice/speech?lang=${lang}&text=${encodeURIComponent(text)}`;
}

// ---------- Player (one shared <audio>, unlocked by a tap) ----------

let state: SpeakState = { status: 'idle' };
const listeners = new Set<() => void>();
function setState(next: SpeakState) {
  state = next;
  listeners.forEach((l) => l());
}

let audio: HTMLAudioElement | null = null;
let run = 0;
let objectUrls: string[] = [];
/** The cue playing now (see playCue), and how to end it early. */
let cue: Promise<void> | null = null;
let cuePlaying = false;
let endCue: (() => void) | null = null;

/** A 0.05 s silent WAV, played inside a tap so iOS lets the same element play the answer later. */
function silentWav(): string {
  const samples = 400;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const w = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  w(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

function element(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  audio ??= new Audio();
  return audio;
}

/** Call inside a tap (mic or speaker button): lets this page play audio that arrives later (iOS, Android). */
export function unlockAudio(): void {
  const el = element();
  if (!el || state.status !== 'idle') return;
  try {
    el.src = silentWav();
    void el.play().catch(() => undefined);
  } catch {
    // Nothing to unlock: the speaker button still works on its own tap.
  }
}

function cleanup() {
  objectUrls.forEach((u) => URL.revokeObjectURL(u));
  objectUrls = [];
}

export function stopSpeaking(): void {
  run++;
  endCue?.();
  const el = audio;
  if (el) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  cleanup();
  setState({ status: 'idle' });
}

async function prefetch(text: string, lang: VoiceLang, myRun: number): Promise<string | null> {
  try {
    const res = await fetch(speechUrl(text, lang), { credentials: 'same-origin', signal: AbortSignal.timeout(START_TIMEOUT_MS + 10_000) });
    if (!res.ok || myRun !== run) return null;
    const url = URL.createObjectURL(await res.blob());
    objectUrls.push(url);
    return url;
  } catch {
    return null;
  }
}

// ---------- Cue: "One moment." while the answer is prepared ----------

const CUES = 3;

/** Plays a short spoken cue in the guide's voice (static file, starts at once). An answer waits for it to finish. */
export function playCue(lang: VoiceLang): void {
  stopSpeaking();
  const el = element();
  if (!el) return;
  const src = `/voice/${lang}-wait-${1 + Math.floor(Math.random() * CUES)}.mp3`;
  cuePlaying = true;
  cue = new Promise<void>((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timer);
      // Only this cue's own handlers: an answer may already be playing on the same element.
      if (el.onended === done) el.onended = null;
      if (el.onerror === done) el.onerror = null;
      if (endCue === done) endCue = null;
      cuePlaying = false;
      resolve();
    };
    const timer = window.setTimeout(done, 4000);
    endCue = done;
    el.onended = done;
    el.onerror = done;
    el.src = src;
    el.play().catch(done);
  });
}

/** Plays one source; resolves true when it ended, false on error, stall or stop. */
function playOne(el: HTMLAudioElement, src: string, myRun: number, id: string, chunk: number): Promise<boolean> {
  return new Promise((resolve) => {
    let started = false;
    const done = (ok: boolean) => {
      window.clearTimeout(timer);
      el.onplaying = el.onended = el.onerror = null;
      resolve(ok);
    };
    const timer = window.setTimeout(() => {
      if (!started) done(false);
    }, START_TIMEOUT_MS);
    el.onplaying = () => {
      started = true;
      if (myRun === run) setState({ status: 'playing', id, chunk });
    };
    el.onended = () => done(true);
    el.onerror = () => done(false);
    el.src = src;
    el.play().catch(() => done(false));
  });
}

/** Speak a reply with Fish Audio. Any failure ends in silence; the text is already on screen. */
export async function speak(id: string, text: string, lang: VoiceLang): Promise<void> {
  // A cue still playing is not cut off mid-word: the answer is fetched meanwhile and starts right after it.
  const waitCue = cuePlaying ? cue : null;
  if (waitCue) {
    run++;
    cleanup();
  } else stopSpeaking();
  const el = element();
  const chunks = chunkText(text);
  if (!el || chunks.length === 0) return;
  const myRun = run;
  setState({ status: 'loading', id });
  // The first chunk streams directly (or downloads during the cue); the rest are fetched while earlier ones play.
  const sources: Promise<string | null>[] = [waitCue ? prefetch(chunks[0], lang, myRun) : Promise.resolve(speechUrl(chunks[0], lang))];
  let next = 1;
  const queueNext = () => {
    if (next < chunks.length) sources.push(prefetch(chunks[next++], lang, myRun));
  };
  queueNext();
  if (waitCue) await waitCue;
  for (let i = 0; i < chunks.length; i++) {
    if (myRun !== run) return;
    const src = await sources[i];
    if (myRun !== run) return;
    if (!src) break;
    queueNext();
    const ok = await playOne(el, src, myRun, id, i);
    if (!ok) break;
  }
  if (myRun === run) {
    cleanup();
    setState({ status: 'idle' });
  }
}

export function useSpeakState(): SpeakState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => ({ status: 'idle' }) as SpeakState,
  );
}

// ---------- Voice turn: a question asked by voice gets a spoken answer ----------

let voiceTurn = false;
export function markVoiceTurn(): void {
  voiceTurn = true;
}
export function clearVoiceTurn(): void {
  voiceTurn = false;
}
/** True once after a voice question; the answer effect consumes it. */
export function takeVoiceTurn(): boolean {
  const was = voiceTurn;
  voiceTurn = false;
  return was;
}

// ---------- Speech in ----------

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionLike;

export function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type ListenState = 'idle' | 'listening' | 'denied';

/**
 * Starts one recognition; the browser ends it by itself when the visitor stops talking. Calls onText with what it
 * hears so far and onFinal once with the transcript. Safari often ends without marking anything final: then the last
 * words it heard count as the transcript. onEnd reports a refused mic (`denied`) and whether anything was heard.
 */
export function listen(
  lang: VoiceLang,
  handlers: { onText: (t: string) => void; onFinal: (t: string) => void; onEnd: (denied: boolean, heard: boolean) => void },
): RecognitionLike | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = lang === 'ar' ? 'ar-AE' : 'en-US';
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.continuous = false;
  let finalText = '';
  let lastText = '';
  let denied = false;
  rec.onresult = (e) => {
    let text = '';
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      text += e.results[i][0]?.transcript ?? '';
      if (e.results[i].isFinal) final = true;
    }
    handlers.onText(text);
    lastText = text;
    if (final) finalText = text;
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') denied = true;
  };
  rec.onend = () => {
    const said = (finalText || lastText).trim();
    if (said) handlers.onFinal(said);
    handlers.onEnd(denied, said !== '');
  };
  try {
    rec.start();
  } catch {
    return null;
  }
  return rec;
}
