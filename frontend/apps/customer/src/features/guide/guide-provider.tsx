'use client';

// Ask Liwa's state, shared by the launchers, the panel and Plan my day (its follow-up chips open the guide).
// It sits outside the session provider (app/(site)/layout.tsx wraps the whole shell), so it never calls useSession().
//  - The conversation survives navigation and reloads in sessionStorage ('liwa.guide.v1'); coordinates never do.
//  - A request in flight keeps running when the panel closes; its answer lights the launcher's unread dot.
//  - One request at a time, no automatic retry, 90 s client timeout (client.ts).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocale } from '@liwa/i18n';
import { api, type Page } from '@/core/api';
import { markAiDown } from './ai-status';
import { AiCallError, askGuide, classify, detectLocale, trimConversation, type AiFailure } from './client';
import type { Coordinates, GuideLocale, GuideMessage, GuideReply } from './types';

const STORAGE_KEY = 'liwa.guide.v1';
/** Enough for a long demo conversation; older turns are still trimmed from what is sent. */
const MAX_STORED_ENTRIES = 40;

export interface UserEntry {
  id: string;
  role: 'user';
  text: string;
}

export interface AssistantEntry {
  id: string;
  role: 'assistant';
  /** The original reply text: sent back verbatim as history. */
  text: string;
  /** The language the answer was asked for. */
  locale: GuideLocale;
  /** Cards and route from the server; absent for turns seeded from Plan my day. */
  reply?: GuideReply;
}

export type GuideEntry = UserEntry | AssistantEntry;

export interface GuideFailure {
  kind: AiFailure;
  /** Rate limit: when Send works again (ms epoch). */
  retryAt?: number;
}

export type LocationStatus = 'off' | 'locating' | 'on' | 'denied';

export interface GuideLocation {
  status: LocationStatus;
  coords?: Coordinates;
}

export interface OpenOptions {
  /** Sent right away (unless a question is already in flight, then it waits in the box). */
  question?: string;
  /** Earlier turns to continue from, e.g. Plan my day's request and the AI's summary. */
  seed?: GuideMessage[];
  /** Language of the seeded answer. */
  locale?: GuideLocale;
}

export interface GuideContextValue {
  /** False without a GuideProvider: entry points hide themselves. */
  available: boolean;
  isOpen: boolean;
  open: (opts?: OpenOptions) => void;
  close: () => void;
  entries: GuideEntry[];
  draft: string;
  setDraft: (text: string) => void;
  /** When the question in flight was sent (ms epoch), else null. */
  pendingSince: number | null;
  failure: GuideFailure | null;
  send: (text?: string, opts?: { voice?: boolean }) => void;
  /** Sends the box's text again after a failure. */
  retry: () => void;
  /** New chat: stops the question in flight and forgets the conversation. */
  reset: () => void;
  location: GuideLocation;
  toggleLocation: () => void;
  unread: boolean;
  /** Grows by one per answer, for the polite live region. */
  answers: number;
}

const noop = () => undefined;

const FALLBACK: GuideContextValue = {
  available: false,
  isOpen: false,
  open: noop,
  close: noop,
  entries: [],
  draft: '',
  setDraft: noop,
  pendingSince: null,
  failure: null,
  send: noop,
  retry: noop,
  reset: noop,
  location: { status: 'off' },
  toggleLocation: noop,
  unread: false,
  answers: 0,
};

const GuideContext = createContext<GuideContextValue>(FALLBACK);

/** The guide, or an inert stand-in (available: false) when no provider is mounted. */
export function useGuide(): GuideContextValue {
  return useContext(GuideContext);
}

// ---------- Region (lazy, cached per page load) ----------

let regionPromise: Promise<string> | null = null;

function regionId(): Promise<string> {
  regionPromise ??= api.get<Page<{ id: string }>>('/regions').then((res) => {
    const id = res.data[0]?.id;
    if (!id) throw new Error('No region');
    return id;
  });
  // A failed lookup is retried next time instead of being cached.
  regionPromise.catch(() => {
    regionPromise = null;
  });
  return regionPromise;
}

// ---------- Storage ----------

let nextId = 0;
const newId = () => `g${Date.now().toString(36)}${(nextId++).toString(36)}`;

function isEntry(value: unknown): value is GuideEntry {
  if (!value || typeof value !== 'object') return false;
  const e = value as { id?: unknown; text?: unknown; role?: unknown; locale?: unknown; reply?: unknown };
  if (typeof e.id !== 'string' || typeof e.text !== 'string') return false;
  if (e.role === 'user') return true;
  if (e.role !== 'assistant' || (e.locale !== 'en' && e.locale !== 'ar')) return false;
  if (e.reply === undefined) return true;
  const r = e.reply as Partial<GuideReply> | null;
  return !!r && typeof r.reply === 'string' && Array.isArray(r.places) && Array.isArray(r.followUps);
}

function readStored(): GuideEntry[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { v?: number; entries?: unknown[] };
    if (parsed.v !== 1 || !Array.isArray(parsed.entries)) return [];
    const entries = parsed.entries.filter(isEntry);
    // A reload in the middle of a question leaves a lone visitor turn: drop it, the box is empty anyway.
    while (entries.length && entries[entries.length - 1].role === 'user') entries.pop();
    return entries;
  } catch {
    return [];
  }
}

function writeStored(entries: GuideEntry[]): void {
  try {
    if (!entries.length) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, entries: entries.slice(-MAX_STORED_ENTRIES) }));
  } catch {
    // Private mode: the conversation lasts until the page reloads.
  }
}

// ---------- Provider ----------

export function GuideProvider({ children }: { children: ReactNode }) {
  const { locale } = useLocale();
  const [isOpen, setIsOpen] = useState(false);
  const [entries, setEntriesState] = useState<GuideEntry[]>([]);
  const [draft, setDraftState] = useState('');
  const [pendingSince, setPendingSince] = useState<number | null>(null);
  const [failure, setFailureState] = useState<GuideFailure | null>(null);
  const [location, setLocationState] = useState<GuideLocation>({ status: 'off' });
  const [unread, setUnread] = useState(false);
  const [answers, setAnswers] = useState(0);
  const [restored, setRestored] = useState(false);

  // Latest values for the async send() (it outlives renders).
  const entriesRef = useRef<GuideEntry[]>([]);
  const draftRef = useRef('');
  const failureRef = useRef<GuideFailure | null>(null);
  const locationRef = useRef<GuideLocation>({ status: 'off' });
  const localeRef = useRef<GuideLocale>(locale);
  const isOpenRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    localeRef.current = locale;
    isOpenRef.current = isOpen;
  });

  const setEntries = useCallback((next: GuideEntry[] | ((current: GuideEntry[]) => GuideEntry[])) => {
    const value = typeof next === 'function' ? next(entriesRef.current) : next;
    entriesRef.current = value;
    setEntriesState(value);
  }, []);

  const setDraft = useCallback((text: string) => {
    draftRef.current = text;
    setDraftState(text);
  }, []);

  const setFailure = useCallback((f: GuideFailure | null) => {
    failureRef.current = f;
    setFailureState(f);
  }, []);

  const setLocation = useCallback((l: GuideLocation) => {
    locationRef.current = l;
    setLocationState(l);
  }, []);

  // Restore the conversation after hydration (sessionStorage is not readable while prerendering).
  useEffect(() => {
    const stored = readStored();
    entriesRef.current = stored;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage is the external sync this effect exists for
    setEntriesState(stored);
    setRestored(true);
  }, []);

  useEffect(() => {
    if (restored) writeStored(entries);
  }, [entries, restored]);

  // Leaving the app (or a hot reload) stops a question in flight.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const send = useCallback(
    (raw?: string, sendOpts?: { voice?: boolean }) => {
      const text = (raw ?? draftRef.current).trim().slice(0, 2000);
      if (!text || controllerRef.current) return;
      const retryAt = failureRef.current?.retryAt;
      if (retryAt && retryAt > Date.now()) return;

      const replyLocale = detectLocale(text, localeRef.current);
      const history: GuideMessage[] = entriesRef.current.map((e) => ({ role: e.role, text: e.text }));
      const userEntry: UserEntry = { id: newId(), role: 'user', text };
      const controller = new AbortController();
      controllerRef.current = controller;
      setEntries((current) => [...current, userEntry]);
      setDraft('');
      setFailure(null);
      setPendingSince(Date.now());

      void (async () => {
        try {
          const region = await regionId();
          if (controller.signal.aborted) return;
          const messages = trimConversation([...history, { role: 'user', text }]);
          const loc = locationRef.current;
          const start = loc.status === 'on' && loc.coords ? loc.coords : undefined;
          const reply = await askGuide(
            { regionId: region, locale: replyLocale, messages, ...(start ? { start } : {}), ...(sendOpts?.voice ? { voice: true } : {}) },
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          setEntries((current) => [...current, { id: newId(), role: 'assistant', text: reply.reply, locale: replyLocale, reply }]);
          if (!isOpenRef.current) setUnread(true);
          setAnswers((n) => n + 1);
        } catch (err) {
          // New chat (or leaving) cancelled it: nothing to report.
          if (controller.signal.aborted) return;
          const error = err instanceof AiCallError ? err : new AiCallError(classify(err, false), err);
          if (error.failure === 'aborted') return;
          // Put the question back in the box so nothing the visitor typed is lost.
          setEntries((current) => current.filter((e) => e.id !== userEntry.id));
          if (!draftRef.current.trim()) setDraft(text);
          setFailure({
            kind: error.failure,
            retryAt: error.failure === 'rate-limited' ? Date.now() + (error.retryAfterSeconds ?? 60) * 1000 : undefined,
          });
          if (error.marksDown) markAiDown();
        } finally {
          if (controllerRef.current === controller) {
            controllerRef.current = null;
            setPendingSince(null);
          }
        }
      })();
    },
    [setDraft, setEntries, setFailure],
  );

  const retry = useCallback(() => send(), [send]);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setPendingSince(null);
    setEntries([]);
    setDraft('');
    setFailure(null);
    setUnread(false);
  }, [setDraft, setEntries, setFailure]);

  const open = useCallback(
    (opts?: OpenOptions) => {
      isOpenRef.current = true;
      setIsOpen(true);
      setUnread(false);
      if (!opts) return;
      const busy = controllerRef.current !== null;
      const seed = opts.seed?.filter((m) => m.text.trim()) ?? [];
      if (seed.length && !busy) {
        const current = entriesRef.current;
        const last = current[current.length - 1];
        const alreadyThere = seed.every((m) => current.some((e) => e.role === m.role && e.text === m.text));
        // A settled conversation ends with the guide (or is empty), so the seed keeps the turns alternating.
        if (!alreadyThere && (!last || last.role === 'assistant') && seed[0].role === 'user') {
          setEntries([
            ...current,
            ...seed.map<GuideEntry>((m) =>
              m.role === 'user'
                ? { id: newId(), role: 'user', text: m.text }
                : { id: newId(), role: 'assistant', text: m.text, locale: opts.locale ?? detectLocale(m.text, localeRef.current) },
            ),
          ]);
        }
      }
      const question = opts.question?.trim();
      if (!question) return;
      if (busy) setDraft(question);
      else send(question);
    },
    [send, setDraft, setEntries],
  );

  const close = useCallback(() => {
    isOpenRef.current = false;
    setIsOpen(false);
  }, []);

  const toggleLocation = useCallback(() => {
    const current = locationRef.current.status;
    if (current === 'on' || current === 'locating') {
      setLocation({ status: 'off' });
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocation({ status: 'denied' });
      return;
    }
    setLocation({ status: 'locating' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        // Switched off again while we were waiting.
        if (locationRef.current.status !== 'locating') return;
        setLocation({ status: 'on', coords: { latitude: pos.coords.latitude, longitude: pos.coords.longitude } });
      },
      () => {
        if (locationRef.current.status === 'locating') setLocation({ status: 'denied' });
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300_000 },
    );
  }, [setLocation]);

  const value = useMemo<GuideContextValue>(
    () => ({
      available: true,
      isOpen,
      open,
      close,
      entries,
      draft,
      setDraft,
      pendingSince,
      failure,
      send,
      retry,
      reset,
      location,
      toggleLocation,
      unread,
      answers,
    }),
    [isOpen, open, close, entries, draft, setDraft, pendingSince, failure, send, retry, reset, location, toggleLocation, unread, answers],
  );

  return <GuideContext.Provider value={value}>{children}</GuideContext.Provider>;
}
