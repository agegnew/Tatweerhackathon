'use client';

// The Liwa Guide sheet: a bottom sheet on phones (nearly full height, above the keyboard), a side panel from 900px.
// Answers are AI-generated and say so; cards and routes are server data. Replies render as plain text (no markdown,
// no links, no HTML), with their line breaks.
import Link from 'next/link';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useLanguageSwitch, useLocale, useT } from '@liwa/i18n';
import { useCountdown, useNow } from '@/core/use-countdown';
import { IconChevronRight, IconNavigate, IconRefresh, IconSparkle, ICON_FLIP_RTL } from '@/core/ui/icons';
import { Sheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import { useIsDesktop, useReducedMotion } from '@/core/use-media';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { useLocations, type Location } from '@/features/discovery/data';
import { useAiAvailability, useAiDown } from './ai-status';
import { guideCopy } from './copy';
import { dirFor, displayText } from './format';
import { useGuide, type AssistantEntry } from './guide-provider';
import s from './guide.module.css';
import { PlaceCard } from './place-card';
import { RouteCard } from './route-card';
import { listen, recognitionCtor, speak, stopSpeaking, takeVoiceTurn, markVoiceTurn, clearVoiceTurn, unlockAudio, useSpeakState, useVoiceAvailable, type ListenState } from './voice';

const STARTERS = ['s1', 's2', 's3', 's4'] as const;

function SendIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
    </svg>
  );
}

/** "Liwa Guide answered." for screen readers, once per answer (the zero-width space makes a repeat re-announce). */
function LiveRegion({ answers }: { answers: number }) {
  const t = useT(guideCopy);
  return (
    <p className={u.srOnly} role="status" aria-live="polite">
      {answers > 0 ? `${t('answered')}${answers % 2 ? '​' : ''}` : ''}
    </p>
  );
}

export function GuidePanel() {
  const g = useGuide();
  const t = useT(guideCopy);
  const availability = useAiAvailability();
  if (!g.available) return null;
  const sheetShown = availability !== 'off' && g.isOpen;
  return (
    <>
      {/* While the sheet is open the page outside the modal <dialog> is inert and silent, so the panel body carries
          its own live region then; this one speaks for an answer that lands after the sheet was closed. */}
      {!sheetShown && <LiveRegion answers={g.answers} />}
      {availability !== 'off' && (
        <Sheet
          open={g.isOpen}
          onClose={g.close}
          variant="side"
          size="m"
          className={s.sheet}
          title={
            <span className={s.titleRow}>
              <IconSparkle size={20} className={s.titleIcon} />
              {t('title')}
            </span>
          }
          footer={<Composer />}
        >
          <PanelBody />
        </Sheet>
      )}
    </>
  );
}

/** True while a rate limit still counts down (Send, starters and follow-ups wait). */
function useWaiting(): boolean {
  const g = useGuide();
  const countdown = useCountdown(g.failure?.kind === 'rate-limited' ? (g.failure.retryAt ?? null) : null);
  return countdown.secondsLeft !== null && countdown.secondsLeft > 0;
}

function useLocationIndex(locations: Location[] | undefined) {
  return useMemo(() => {
    const byBusiness = new Map<string, Location>();
    for (const l of locations ?? []) if (!byBusiness.has(l.business.id)) byBusiness.set(l.business.id, l);
    return byBusiness;
  }, [locations]);
}

/** Keeps the sheet's height on the visual viewport, so the composer stays above an on-screen keyboard (phones). */
function useVisualViewport(anchor: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const dialog = anchor.current?.closest('dialog');
    const vv = window.visualViewport;
    if (!dialog || !vv) return;
    const update = () => {
      dialog.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      dialog.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      dialog.style.removeProperty('--vvh');
      dialog.style.removeProperty('--vvt');
    };
  }, [anchor]);
}

function PanelBody() {
  const g = useGuide();
  const t = useT(guideCopy);
  const lang = useLanguageSwitch();
  const reduced = useReducedMotion();
  const resting = useAiDown();
  const waiting = useWaiting();
  const { locations } = useLocations();
  const byBusiness = useLocationIndex(locations);
  const rootRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastAnswerRef = useRef<HTMLLIElement>(null);
  const seen = useRef<{ count: number; pending: boolean } | null>(null);

  useVisualViewport(rootRef);

  const pending = g.pendingSince !== null;
  const lastAssistantIndex = findLastIndex(g.entries, (e) => e.role === 'assistant');

  // Scroll: to the end on open, to a new question or the typing dots, to the top of a new answer.
  useLayoutEffect(() => {
    const prev = seen.current;
    seen.current = { count: g.entries.length, pending };
    const behavior: ScrollBehavior = prev && !reduced ? 'smooth' : 'auto';
    const last = g.entries[g.entries.length - 1];
    if (prev && last?.role === 'assistant' && g.entries.length > prev.count) {
      lastAnswerRef.current?.scrollIntoView({ block: 'start', behavior });
      return;
    }
    if (!prev || g.entries.length !== prev.count || (pending && !prev.pending)) endRef.current?.scrollIntoView({ block: 'end', behavior });
  }, [g.entries, pending, reduced]);

  // Asked by voice: the answer is spoken (Fish Audio only; silent if it fails).
  const lastEntry = g.entries[g.entries.length - 1];
  useEffect(() => {
    if (lastEntry?.role === 'assistant' && takeVoiceTurn()) void speak(lastEntry.id, lastEntry.text, lastEntry.locale);
  }, [lastEntry]);
  useEffect(() => () => stopSpeaking(), []);

  const empty = g.entries.length === 0 && !pending;
  const myPosition = g.location.status === 'on' ? g.location.coords : undefined;

  return (
    <div className={s.panel} ref={rootRef}>
      <LiveRegion answers={g.answers} />
      <div className={s.toolbar}>
        <button type="button" className={s.toolButton} onClick={lang.toggle} lang={lang.other} title={lang.ariaLabel}>
          {lang.label}
        </button>
        {g.entries.length > 0 && (
          <button type="button" className={s.toolButton} onClick={g.reset}>
            <IconRefresh size={16} />
            {t('newChat')}
          </button>
        )}
      </div>

      {empty ? (
        <div className={s.empty}>
          <span className={s.introIcon} aria-hidden="true">
            <IconSparkle size={24} />
          </span>
          <div className={u.stack} style={{ gap: '0.35rem' }}>
            <p className={u.h3}>{t('intro')}</p>
            <p className={`${u.small} ${u.muted}`}>{t('introNote')}</p>
          </div>
          <div className={s.starters} role="group" aria-label={t('startersLabel')}>
            {STARTERS.map((key) => (
              <button key={key} type="button" className={s.starter} onClick={() => g.send(t(`starters.${key}`))} disabled={waiting}>
                <span>{t(`starters.${key}`)}</span>
                <IconChevronRight size={18} className={ICON_FLIP_RTL} />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ol className={s.thread} aria-label={t('conversation')}>
          {g.entries.map((entry, i) =>
            entry.role === 'user' ? (
              <li key={entry.id} className={s.userItem}>
                <span className={u.srOnly}>{t('youSaid')}</span>
                {/* A tapped follow-up keeps the server's words in the history; it reads the way its chip did. */}
                <p className={s.userBubble} dir="auto">
                  {displayText(entry.text)}
                </p>
              </li>
            ) : (
              <li key={entry.id} className={s.answer} ref={i === lastAssistantIndex ? lastAnswerRef : undefined}>
                <Answer
                  entry={entry}
                  latest={i === g.entries.length - 1}
                  blocked={pending || waiting}
                  byBusiness={byBusiness}
                  locations={locations}
                  myPosition={myPosition}
                />
              </li>
            ),
          )}
        </ol>
      )}

      {pending && <Pending since={g.pendingSince ?? 0} />}
      {g.failure && !pending && <FailureBlock />}
      {!g.failure && !pending && resting && <Resting />}
      <div ref={endRef} />
    </div>
  );
}

function findLastIndex<T>(list: readonly T[], test: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) return i;
  return -1;
}

interface AnswerProps {
  entry: AssistantEntry;
  latest: boolean;
  /** A question is in flight or a rate limit counts down: follow-ups wait. */
  blocked: boolean;
  byBusiness: Map<string, Location>;
  locations: Location[] | undefined;
  myPosition: { latitude: number; longitude: number } | undefined;
}

function Answer({ entry, latest, blocked, byBusiness, locations, myPosition }: AnswerProps) {
  const g = useGuide();
  const t = useT(guideCopy);
  const reply = entry.reply;
  const followUps = latest ? (reply?.followUps ?? []) : [];
  return (
    <>
      <span className={u.srOnly}>{t('guideSaid')}</span>
      <span className={s.answerHead}>
        <span className={s.who}>
          <span className={s.avatar} aria-hidden="true">
            <IconSparkle size={15} />
          </span>
          {t('aiLabel')}
        </span>
        <SpeakButton id={entry.id} text={entry.text} lang={entry.locale} />
      </span>
      <p className={`${s.replyText} ${s.replyBubble}`} lang={entry.locale} dir={dirFor(entry.locale)}>
        {displayText(entry.text)}
      </p>
      {reply && reply.places.length > 0 && (
        <ul className={s.places} aria-label={t('placesLabel')}>
          {reply.places.map((card) => (
            <PlaceCard key={`${card.businessId}-${card.branchId}`} card={card} location={byBusiness.get(card.businessId)} answerLocale={entry.locale} onOpen={g.close} />
          ))}
        </ul>
      )}
      {reply?.route && reply.route.stops.length > 0 && (
        <RouteCard
          route={reply.route}
          answerText={entry.text}
          answerLocale={entry.locale}
          places={reply.places}
          locations={locations}
          myPosition={myPosition}
          onLeave={g.close}
        />
      )}
      {followUps.length > 0 && (
        <div className={s.followUps} role="group" aria-label={t('followUpsLabel')}>
          {/* Shown without the seed's "Demo " prefix like the reply; the server's own words are what get sent. */}
          {followUps.map((q) => (
            <button key={q} type="button" className={s.followUp} onClick={() => g.send(q)} disabled={blocked} lang={entry.locale} dir={dirFor(entry.locale)}>
              {displayText(q)}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function Pending({ since }: { since: number }) {
  const t = useT(guideCopy);
  const now = useNow();
  const elapsed = now === null ? 0 : now - since;
  const status = elapsed >= 15_000 ? t('thinking2') : elapsed >= 6_000 ? t('thinking1') : t('thinking0');
  return (
    <div className={s.pending}>
      <span className={s.dots} aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      <span>{status}</span>
    </div>
  );
}

/** The guide is off or busy: the core flows still work, so point to them. */
function Resting({ alert = false }: { alert?: boolean }) {
  const g = useGuide();
  const t = useT(guideCopy);
  return (
    <div className={s.failure}>
      <p className={u.notice} role={alert ? 'alert' : undefined}>
        <IconSparkle size={18} />
        <span>{t('errors.unavailable')}</span>
      </p>
      <div className={s.failureActions}>
        <Link href="/" className={`${u.btn} ${u.btnSmall}`} onClick={g.close}>
          {t('searchMap')}
        </Link>
        <Link href="/plan" className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`} onClick={g.close}>
          {t('planDay')}
        </Link>
      </div>
    </div>
  );
}

function FailureBlock() {
  const g = useGuide();
  const t = useT(guideCopy);
  const failure = g.failure;
  const countdown = useCountdown(failure?.kind === 'rate-limited' ? (failure.retryAt ?? null) : null);
  if (!failure) return null;

  if (failure.kind === 'unavailable') return <Resting alert />;

  if (failure.kind === 'no-places') {
    return (
      <p className={u.notice} role="alert">
        {t('errors.noPlaces')}
      </p>
    );
  }

  const message =
    failure.kind === 'declined'
      ? t('errors.declined')
      : failure.kind === 'rate-limited'
        ? t('errors.rateLimited')
        : failure.kind === 'timeout'
          ? t('errors.timeout')
          : failure.kind === 'network'
            ? t('errors.network')
            : t('errors.generic');
  const waiting = failure.kind === 'rate-limited' && countdown.secondsLeft !== null && countdown.secondsLeft > 0;
  // A refusal is answered by rephrasing, not by sending the same words again.
  const canRetry = failure.kind !== 'declined';

  return (
    <div className={s.failure}>
      <p className={u.error} role="alert">
        {message}
        {waiting && (
          <>
            {' '}
            <span className={u.tabular}>{t('retryIn', { count: countdown.secondsLeft ?? 0 })}</span>
          </>
        )}
      </p>
      {canRetry && (
        <div className={s.failureActions}>
          <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`} onClick={g.retry} disabled={waiting || !g.draft.trim()}>
            <IconRefresh size={16} />
            {t('retry')}
          </button>
        </div>
      )}
    </div>
  );
}

function Composer() {
  const g = useGuide();
  const t = useT(guideCopy);
  const desktop = useIsDesktop();
  const ref = useRef<HTMLTextAreaElement>(null);
  const waiting = useWaiting();
  const pending = g.pendingSince !== null;
  const canSend = g.draft.trim().length > 0 && !pending && !waiting;

  // 1 to 4 lines, growing with the text.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [g.draft]);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (canSend) g.send();
  }

  const loc = g.location.status;
  return (
    <div className={s.composerArea}>
      <div className={s.locRow}>
        <button type="button" className={`${u.chip} ${s.locChip}`} aria-pressed={loc === 'on'} onClick={g.toggleLocation} disabled={loc === 'locating'}>
          <IconNavigate size={16} />
          {loc === 'locating' ? t('locating') : loc === 'on' ? t('locOn') : t('locOff')}
        </button>
        {loc === 'denied' && <span className={`${u.caption} ${u.muted}`}>{t('locDenied')}</span>}
        {loc === 'on' && <span className={`${u.caption} ${u.muted}`}>{t('locOnHint')}</span>}
      </div>
      <form
        className={s.composer}
        onSubmit={(e) => {
          e.preventDefault();
          clearVoiceTurn();
          if (canSend) g.send();
        }}
      >
        <label htmlFor="liwa-guide-input" className={u.srOnly}>
          {t('composerLabel')}
        </label>
        <textarea
          id="liwa-guide-input"
          ref={ref}
          className={s.textarea}
          rows={1}
          dir="auto"
          value={g.draft}
          onChange={(e) => g.setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('placeholder')}
          maxLength={2000}
          enterKeyHint="send"
          autoComplete="off"
          autoCorrect="on"
          spellCheck
          data-autofocus={desktop ? true : undefined}
        />
        <MicButton />
        <button type="submit" className={s.sendButton} disabled={!canSend} aria-label={t('send')}>
          {pending ? <span className={s.spinner} aria-hidden="true" /> : <SendIcon />}
        </button>
      </form>
      <p className={s.privacy}>{t('privacy')}</p>
    </div>
  );
}


function SpeakButton({ id, text, lang }: { id: string; text: string; lang: 'en' | 'ar' }) {
  const t = useT(guideCopy);
  const voice = useVoiceAvailable();
  const st = useSpeakState();
  if (!voice || !text.trim()) return null;
  const mine = st.status !== 'idle' && st.id === id;
  return (
    <button
      type="button"
      className={`${s.speakButton} ${mine ? s.speakOn : ''}`}
      aria-label={mine ? (st.status === 'loading' ? t('voiceLoading') : t('stopVoice')) : t('play')}
      aria-pressed={mine}
      onClick={() => {
        if (mine) return stopSpeaking();
        unlockAudio();
        void speak(id, text, lang);
      }}
    >
      {mine && st.status === 'loading' ? <span className={s.speakSpinner} aria-hidden="true" /> : mine ? <StopGlyph /> : <SpeakerGlyph />}
    </button>
  );
}

function SpeakerGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  );
}

function StopGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </svg>
  );
}

function MicGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

/** Tap to talk; the transcript is sent and the answer is spoken. Hidden where the browser has no speech input. */
function MicButton() {
  const g = useGuide();
  const t = useT(guideCopy);
  const { locale } = useLocale();
  const [supported, setSupported] = useState(false);
  const [mode, setMode] = useState<ListenState>('idle');
  const rec = useRef<ReturnType<typeof listen>>(null);
  const pending = g.pendingSince !== null;

  useEffect(() => {
    const id = window.setTimeout(() => setSupported(recognitionCtor() !== null), 0);
    return () => {
      window.clearTimeout(id);
      rec.current?.abort();
    };
  }, []);

  if (!supported) return null;
  if (mode === 'denied') {
    return (
      <span className={s.micOff} role="status">
        {t('micOff')}
      </span>
    );
  }
  const on = mode === 'listening';
  return (
    <button
      type="button"
      className={`${s.micButton} ${on ? s.micOn : ''}`}
      aria-label={on ? t('micStop') : t('mic')}
      aria-pressed={on}
      disabled={pending && !on}
      onClick={() => {
        if (on) {
          rec.current?.stop();
          return;
        }
        stopSpeaking();
        unlockAudio();
        rec.current = listen(locale === 'ar' ? 'ar' : 'en', {
          onText: (text) => g.setDraft(text),
          onFinal: (text) => {
            markVoiceTurn();
            g.send(text);
          },
          onEnd: (denied) => {
            rec.current = null;
            setMode(denied ? 'denied' : 'idle');
          },
        });
        if (rec.current) setMode('listening');
      }}
    >
      {on ? <span className={s.micPulse} aria-hidden="true" /> : null}
      <MicGlyph />
    </button>
  );
}
