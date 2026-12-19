'use client';

// Voice chat with Liwa, hands-free: tap the mic once, talk, and it sends when you stop. A short spoken cue ("One
// moment.") plays at once, the answer is spoken (Fish Audio) with its sentence highlighted as it is said, the places it
// names appear as cards to tap, and then it listens again. Tap the circle to send early or to interrupt; ✕ ends it.
// Before the first question, three sample questions can be tapped instead of spoken (a noisy festival, a refused mic).
// The speech language can be switched (an English speaker in the Arabic app). The questions and answers also land in
// the chat behind it. Speech in is the browser's; when a browser will not start listening on its own (iOS after an
// answer), it waits for a tap instead of failing silently.
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { businessPhoto, photoUrl } from '@/core/photos';
import u from '@/core/ui/ui.module.css';
// eslint-disable-next-line no-restricted-imports -- same as guide-panel: the feature index would import back here (cycle)
import { useLocations, type Location } from '@/features/discovery/data';
import { guideCopy } from './copy';
import { dirFor, displayText, hoursText, placeNames } from './format';
import { useGuide, type AssistantEntry } from './guide-provider';
import s from './guide.module.css';
import type { GuidePlaceCard } from './types';
import { chunkText, listen, playCue, speak, stopSpeaking, unlockAudio, useSpeakState, useVoiceAvailable, type VoiceLang } from './voice';

export type VoicePhase = 'off' | 'listening' | 'thinking' | 'speaking' | 'paused' | 'denied';

/** Two quiet turns in a row (nothing heard) pause the loop until a tap. */
const MAX_QUIET_TURNS = 2;

export function useVoiceChat() {
  const g = useGuide();
  const { locale } = useLocale();
  const voiceOut = useVoiceAvailable();
  const [phase, setPhaseState] = useState<VoicePhase>('off');
  const [heard, setHeard] = useState('');
  const [answer, setAnswer] = useState<AssistantEntry | null>(null);
  /** Questions asked in this voice session (the sample questions show before the first one). */
  const [turns, setTurns] = useState(0);
  /** Speech language chosen in the voice screen; null = the app's language. */
  const [chosenLang, setChosenLang] = useState<VoiceLang | null>(null);
  const phaseRef = useRef<VoicePhase>('off');
  const rec = useRef<ReturnType<typeof listen>>(null);
  const quiet = useRef(0);
  /** Index in the conversation from which the answer to the latest voice question is awaited. */
  const awaitFrom = useRef<number | null>(null);
  const entriesRef = useRef(g.entries);
  const lang: VoiceLang = chosenLang ?? (locale === 'ar' ? 'ar' : 'en');
  const langRef = useRef(lang);
  const sendRef = useRef(g.send);
  const voiceOutRef = useRef(voiceOut);
  /** startListening, for the quiet-turn retry inside its own callbacks. */
  const listenAgain = useRef<(byTap: boolean) => void>(() => undefined);

  useEffect(() => {
    entriesRef.current = g.entries;
    sendRef.current = g.send;
    langRef.current = lang;
    voiceOutRef.current = voiceOut;
  });

  const setPhase = (p: VoicePhase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };

  const stopListening = () => {
    const r = rec.current;
    rec.current = null;
    if (r) {
      r.onend = null;
      r.onresult = null;
      r.onerror = null;
      try {
        r.abort();
      } catch {
        // Already ended.
      }
    }
  };

  /** Sends one question (spoken or tapped) and plays the cue while the answer is prepared. */
  const submit = useCallback((text: string) => {
    quiet.current = 0;
    setHeard(text);
    setAnswer(null);
    setTurns((n) => n + 1);
    awaitFrom.current = entriesRef.current.length;
    setPhase('thinking');
    if (voiceOutRef.current) playCue(langRef.current);
    navigator.vibrate?.(10);
    sendRef.current(text, { voice: true });
  }, []);

  /** Listens for one question. `byTap` is true inside a tap (iOS lets listening start only then). */
  const startListening = useCallback(
    (byTap: boolean) => {
      stopSpeaking();
      stopListening();
      setHeard('');
      const r = listen(langRef.current, {
        onText: (text) => setHeard(text),
        onFinal: (text) => {
          if (phaseRef.current !== 'listening') return;
          submit(text);
        },
        onEnd: (denied, said) => {
          if (rec.current !== r) return;
          rec.current = null;
          if (phaseRef.current !== 'listening') return;
          // Refused while starting by itself (not a tap): the browser wants a tap, not a different mic setting.
          if (denied) return setPhase(byTap ? 'denied' : 'paused');
          if (said) return;
          quiet.current += 1;
          if (quiet.current >= MAX_QUIET_TURNS) setPhase('paused');
          else listenAgain.current(false);
        },
      });
      if (!r) {
        setPhase(byTap ? 'denied' : 'paused');
        return;
      }
      rec.current = r;
      setPhase('listening');
    },
    [submit],
  );

  useEffect(() => {
    listenAgain.current = startListening;
  }, [startListening]);

  /** Opens voice chat. Call inside the mic tap. */
  const start = useCallback(() => {
    unlockAudio();
    quiet.current = 0;
    setAnswer(null);
    setTurns(0);
    startListening(true);
  }, [startListening]);

  const end = useCallback(() => {
    awaitFrom.current = null;
    stopListening();
    stopSpeaking();
    setHeard('');
    setAnswer(null);
    setPhase('off');
  }, []);

  /** The circle: send early while listening, interrupt while speaking, start again when paused. */
  const tap = useCallback(() => {
    const p = phaseRef.current;
    if (p === 'listening') {
      rec.current?.stop();
      return;
    }
    if (p === 'speaking' || p === 'paused' || p === 'denied') {
      unlockAudio();
      quiet.current = 0;
      startListening(true);
    }
  }, [startListening]);

  /** A sample question tapped instead of spoken (inside the tap, so the cue may play). */
  const ask = useCallback(
    (text: string) => {
      if (phaseRef.current === 'thinking') return;
      stopListening();
      submit(text);
    },
    [submit],
  );

  /** Switches the speech language; listening restarts in it (inside the tap). */
  const toggleLang = useCallback(() => {
    const next: VoiceLang = langRef.current === 'ar' ? 'en' : 'ar';
    setChosenLang(next);
    langRef.current = next;
    if (phaseRef.current === 'listening') startListening(true);
  }, [startListening]);

  // The answer arrived (or the question failed): speak it, then listen again.
  const pending = g.pendingSince !== null;
  useEffect(() => {
    if (phaseRef.current !== 'thinking' || awaitFrom.current === null) return;
    const reply = g.entries.slice(awaitFrom.current).find((e): e is AssistantEntry => e.role === 'assistant');
    if (reply) {
      awaitFrom.current = null;
      setAnswer(reply);
      if (!voiceOutRef.current) {
        startListening(false);
        return;
      }
      setPhase('speaking');
      void speak(reply.id, reply.text, reply.locale).then(() => {
        // Still speaking this answer (not interrupted or ended): the visitor's turn again.
        if (phaseRef.current === 'speaking') startListening(false);
      });
      return;
    }
    if (!pending && g.failure) {
      awaitFrom.current = null;
      stopSpeaking();
      setPhase('paused');
    }
  }, [g.entries, pending, g.failure, startListening]);

  // Leaving the guide ends voice chat.
  useEffect(() => end, [end]);

  return { phase, heard, answer, turns, lang, start, end, tap, ask, toggleLang };
}

export type VoiceChat = ReturnType<typeof useVoiceChat>;

/** The full-panel voice screen; rendered into the guide's dialog so it covers the whole panel. */
export function VoiceOverlay({ chat, host }: { chat: VoiceChat; host: HTMLElement | null }) {
  const t = useT(guideCopy);
  const g = useGuide();
  if (chat.phase === 'off' || !host) return null;
  const { phase, answer } = chat;
  const label = t(`voice.${phase === 'denied' ? 'denied' : phase}`);
  const orbLabel = phase === 'listening' ? t('voice.orbListen') : phase === 'speaking' ? t('voice.orbSpeak') : t('voice.orbPaused');
  const failed = phase === 'paused' && g.failure !== null;
  const showAnswer = answer && (phase === 'speaking' || ((phase === 'paused' || phase === 'denied') && !chat.heard));
  const samples = chat.turns === 0 && !chat.heard && phase !== 'thinking';
  const places = answer?.reply?.places.slice(0, 3) ?? [];
  const route = answer?.reply?.route && answer.reply.route.stops.length > 0;
  /** Leaves voice for the chat (a route card lives there) or for a store page. */
  const leave = (closeGuide: boolean) => {
    chat.end();
    if (closeGuide) g.close();
  };

  return createPortal(
    <div className={s.voice} data-phase={phase} role="dialog" aria-modal="true" aria-label={t('voice.end')}>
      <button type="button" className={s.voiceLang} onClick={chat.toggleLang} aria-label={t('voice.langLabel')}>
        <GlobeGlyph />
        <span lang={chat.lang}>{chat.lang === 'ar' ? 'العربية' : 'English'}</span>
      </button>
      <button type="button" className={s.voiceClose} onClick={chat.end} aria-label={t('voice.end')}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>

      <div className={s.voiceCenter}>
        <button type="button" className={s.voiceOrb} onClick={chat.tap} disabled={phase === 'thinking'} aria-label={orbLabel}>
          <span className={s.voiceRing} aria-hidden="true" />
          <span className={s.voiceRing2} aria-hidden="true" />
          <span className={s.voiceSpin} aria-hidden="true" />
          <span className={s.voiceCore} aria-hidden="true" />
        </button>
        <p className={s.voiceState} role="status" aria-live="polite">
          {failed ? t('errors.generic') : label}
        </p>
        {showAnswer ? (
          <Spoken entry={answer} live={phase === 'speaking'} />
        ) : (
          chat.heard && (
            <p className={s.voiceHeard} dir="auto">
              {chat.heard}
            </p>
          )
        )}
      </div>

      <div className={s.voiceBottom}>
        {samples && (
          <div className={s.voiceSamples} role="group" aria-label={t('voice.try')}>
            {(['sample1', 'sample2', 'sample3'] as const).map((k) => (
              <button key={k} type="button" className={s.voiceChip} onClick={() => chat.ask(t(`voice.${k}`))}>
                {t(`voice.${k}`)}
              </button>
            ))}
          </div>
        )}
        {places.length > 0 && phase !== 'thinking' && <VoicePlaces places={places} onOpen={() => leave(true)} />}
        {route && phase !== 'thinking' && (
          <button type="button" className={`${u.btn} ${u.btnSecondary} ${s.voiceRoute}`} onClick={() => leave(false)}>
            {t('voice.seeRoute')}
          </button>
        )}
      </div>
    </div>,
    host,
  );
}

/** The answer, sentence by sentence: the one being said is dark, so the words can be followed. */
function Spoken({ entry, live }: { entry: AssistantEntry; live: boolean }) {
  const st = useSpeakState();
  const chunks = useMemo(() => chunkText(entry.text, Infinity), [entry.text]);
  const current = live && st.status === 'playing' && st.id === entry.id ? st.chunk : -1;
  const now = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    now.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [current]);
  return (
    <p className={s.voiceText} data-live={live ? '' : undefined} lang={entry.locale} dir={dirFor(entry.locale)}>
      {chunks.map((c, i) => (
        <span key={i} ref={i === current ? now : undefined} className={i === current ? s.voiceNow : undefined}>
          {displayText(c)}{' '}
        </span>
      ))}
    </p>
  );
}

/** The places the spoken answer named (the map's data, loaded once, gives their photos). */
function VoicePlaces({ places, onOpen }: { places: GuidePlaceCard[]; onOpen: () => void }) {
  const t = useT(guideCopy);
  const { locations } = useLocations();
  return (
    <ul className={s.voicePlaces} aria-label={t('placesLabel')}>
      {places.map((card) => (
        <VoicePlace key={`${card.businessId}-${card.branchId}`} card={card} location={locations?.find((l) => l.business.id === card.businessId)} onOpen={onOpen} />
      ))}
    </ul>
  );
}

/** A place the spoken answer named: photo, name, open now. Opens its store page. */
function VoicePlace({ card, location, onOpen }: { card: GuidePlaceCard; location: Location | undefined; onOpen: () => void }) {
  const t = useT(guideCopy);
  const f = useFormat();
  const names = placeNames(card.name, f.locale);
  const hours = hoursText(card, t, f);
  const photo = photoUrl(businessPhoto(location?.business ?? { name: card.name }), 'sm');
  return (
    <li>
      <Link href={`/businesses/${card.businessId}`} className={s.voicePlace} onClick={onOpen}>
        {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
        <img src={photo} alt="" loading="lazy" />
        <span className={s.voicePlaceText}>
          <span className={s.voicePlaceName} lang={names.primaryLang} dir={dirFor(names.primaryLang)}>
            {names.primary || t('businessFallback')}
          </span>
          <span className={s.voicePlaceMeta}>
            <span className={card.openNow ? u.openDot : u.closedDot} aria-hidden="true" />
            <span lang={hours.lang}>{hours.text}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}

function GlobeGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9M12 3C9.5 5.6 8.2 8.6 8.2 12s1.3 6.4 3.8 9" />
    </svg>
  );
}
