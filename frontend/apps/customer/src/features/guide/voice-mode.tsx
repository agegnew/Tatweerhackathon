'use client';

// Voice chat with Liwa, hands-free: tap the mic once, talk, and it sends when you stop; the answer is spoken (Fish
// Audio), then it listens again. Tap the circle to send early or to interrupt; ✕ ends it. The questions and answers
// also land in the chat behind it. Speech in is the browser's; when a browser will not start listening on its own
// (iOS after an answer), it waits for a tap instead of failing silently.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocale, useT } from '@liwa/i18n';
import { guideCopy } from './copy';
import { dirFor } from './format';
import { useGuide, type AssistantEntry } from './guide-provider';
import s from './guide.module.css';
import { listen, speak, stopSpeaking, unlockAudio, useVoiceAvailable, type VoiceLang } from './voice';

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
  const phaseRef = useRef<VoicePhase>('off');
  const rec = useRef<ReturnType<typeof listen>>(null);
  const quiet = useRef(0);
  /** Index in the conversation from which the answer to the latest voice question is awaited. */
  const awaitFrom = useRef<number | null>(null);
  const entriesRef = useRef(g.entries);
  const lang: VoiceLang = locale === 'ar' ? 'ar' : 'en';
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

  /** Listens for one question. `byTap` is true inside a tap (iOS lets listening start only then). */
  const startListening = useCallback((byTap: boolean) => {
    stopSpeaking();
    stopListening();
    setHeard('');
    const r = listen(langRef.current, {
      onText: (text) => setHeard(text),
      onFinal: (text) => {
        if (phaseRef.current !== 'listening') return;
        quiet.current = 0;
        setHeard(text);
        setAnswer(null);
        awaitFrom.current = entriesRef.current.length;
        setPhase('thinking');
        sendRef.current(text, { voice: true });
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
  }, []);

  useEffect(() => {
    listenAgain.current = startListening;
  }, [startListening]);

  /** Opens voice chat. Call inside the mic tap. */
  const start = useCallback(() => {
    unlockAudio();
    quiet.current = 0;
    setAnswer(null);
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
      setPhase('paused');
    }
  }, [g.entries, pending, g.failure, startListening]);

  // Leaving the guide ends voice chat.
  useEffect(() => end, [end]);

  return { phase, heard, answer, start, end, tap };
}

export type VoiceChat = ReturnType<typeof useVoiceChat>;

/** The full-panel voice screen; rendered into the guide's dialog so it covers the whole panel. */
export function VoiceOverlay({ chat, host }: { chat: VoiceChat; host: HTMLElement | null }) {
  const t = useT(guideCopy);
  const g = useGuide();
  if (chat.phase === 'off' || !host) return null;
  const { phase } = chat;
  const label = t(`voice.${phase === 'denied' ? 'denied' : phase}`);
  const orbLabel = phase === 'listening' ? t('voice.orbListen') : phase === 'speaking' ? t('voice.orbSpeak') : t('voice.orbPaused');
  const text = phase === 'speaking' && chat.answer ? chat.answer.text : chat.heard;
  const failed = phase === 'paused' && g.failure !== null;
  return createPortal(
    <div className={s.voice} data-phase={phase} role="dialog" aria-modal="true" aria-label={t('voice.end')}>
      <button type="button" className={s.voiceClose} onClick={chat.end} aria-label={t('voice.end')}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
      <div className={s.voiceCenter}>
        <button type="button" className={s.voiceOrb} onClick={chat.tap} disabled={phase === 'thinking'} aria-label={orbLabel}>
          <span className={s.voiceRing} aria-hidden="true" />
          <span className={s.voiceRing2} aria-hidden="true" />
          <span className={s.voiceCore} aria-hidden="true" />
        </button>
        <p className={s.voiceState} role="status" aria-live="polite">
          {failed ? t('errors.generic') : label}
        </p>
        {text && (
          <p className={s.voiceText} dir={phase === 'speaking' && chat.answer ? dirFor(chat.answer.locale) : 'auto'}>
            {text}
          </p>
        )}
      </div>
    </div>,
    host,
  );
}
