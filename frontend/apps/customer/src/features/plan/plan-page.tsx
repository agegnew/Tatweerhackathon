'use client';

// Plan my day. The visitor says who is coming, for how long and what they love; Liwa builds a route through places
// that are open while they are there.
//  - With the AI (default): POST /v1/routes/assistant reads the words, plans with the same deterministic planner and
//    explains it (summary, a note per stop, "What we understood"). "Adjust" hands the plan back to the visitor's own
//    words and the planner without AI.
//  - Without it: the local parser (understand.ts) and POST /v1/routes/preview. This is also the silent fallback when
//    the AI is off, resting, slow, rate-limited or unreachable; the route then says it was planned without the AI.
//  - If the planner itself is down, the open places are listed with directions (FE-026 "labelled list fallback").
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError, errorMessage, newIdempotencyKey } from '@/core/api';
import { closesToday } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl } from '@/core/photos';
import { useSession } from '@/core/session';
import { IconCar, IconCheck, IconChevronLeft, IconClose, IconCube, IconInfo, IconMic, IconNavigate, IconPin, IconRefresh, IconRoute, IconSparkle, IconWalk } from '@/core/ui/icons';
import { MapSheet, sheetPadding } from '@/core/ui/map-sheet';
import u from '@/core/ui/ui.module.css';
import { useIsDesktop, useViewportHeight } from '@/core/use-media';
import { businessName, directionsUrl, OpenState, toPlace, uniqueBusinesses, useLocations, type Location } from '@/features/discovery';
import {
  AiCallError,
  detectLocale,
  dirFor,
  displayText,
  isAiDown,
  isWalkingRoute,
  loadPlanResult,
  markAiDown,
  PLAN_HANDOFF_EVENT,
  planWithAssistant,
  savePlanResult,
  useAiAvailability,
  useGuide,
  type PlanAi,
  type PlanResult,
  type PlanStart,
  type RoutePreview,
  type RouteStop,
} from '@/features/guide';
import { LiwaMap, type MapPlace } from '@/features/map';
import { describeUnderstood, refreshRequest, requestFromUnderstood, toUnderstood, type RouteRequestBody } from './assistant';
import { planAiCopy, planCopy } from './copy';
import p from './plan.module.css';
import { roadBetween, type Road } from './road';
import { plannerInterests, understand, type Understood } from './understand';

type Start = PlanStart;

/** Liwa City (Mezaira'a), where the festival and most visitors begin. */
const LIWA_CITY: Start = { lat: 23.1386, lng: 53.7872, label: 'Liwa City', mine: false, place: 'city' };

/** Food and drink, things to do, or crafts: Swap offers places of the same kind first. */
function kindOf(category: string): string {
  if (/FOOD|SWEET|COFFEE|DATES|HONEY|KARAK|BAKERY/.test(category)) return 'eat';
  if (/EXPERIENCE|TOUR|CAMP|RIDE/.test(category)) return 'do';
  return 'make';
}

/** Farther than this from Liwa City, the visitor is still on the way in: the day is planned from Liwa and the drive in is drawn first. */
const FAR_KM = 25;

function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

/** Road kilometres between the stops ("3.2"), or ''. From far away the drive in is left out: it has its own line below. */
function routeKm(road: Road | null, far: boolean): string {
  const meters = road?.meters === undefined ? undefined : far ? (road.firstLegMeters === undefined ? undefined : road.meters - road.firstLegMeters) : road.meters;
  if (meters === undefined || meters <= 0) return '';
  return (meters / 1000).toFixed(meters < 10000 ? 1 : 0);
}

/** Rough drive to Liwa City: roads run about 1.3 times the straight line, at about 90 km/h. */
function driveMinutesToLiwa(from: Start): number {
  return Math.round(((kmBetween(from, LIWA_CITY) * 1.3) / 90) * 60);
}

/** The later of the planned start and the arrival after `driveMinutes` from now. */
function afterDrive(startsAt: Date, driveMinutes: number): string {
  return new Date(Math.max(startsAt.getTime(), Date.now() + driveMinutes * 60_000)).toISOString();
}

function nowMs(): number {
  return Date.now();
}

/** `minutes` from now. */
function inMinutes(minutes: number): Date {
  return new Date(Date.now() + minutes * 60_000);
}

/** "3:40 PM" in Liwa time, `minutes` from now (for the AI's prompt, which is in English). */
function clockIn(minutes: number): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dubai' }).format(new Date(Date.now() + minutes * 60_000));
}

/** The planner's warnings the screen explains in words (others show without their code). */
const WARNING_CODES = ['TRAVEL_ESTIMATE_STRAIGHT_LINE', 'OPENING_HOURS_CHECKED', 'SPEND_ESTIMATE', 'ROUTE_ESTIMATE_UNAVAILABLE', 'STOP_UNAVAILABLE'] as const;
type WarningCode = (typeof WARNING_CODES)[number];

function warningCode(w: string): WarningCode | null {
  const code = w.split(':')[0];
  return (WARNING_CODES as readonly string[]).includes(code) ? (code as WarningCode) : null;
}

/** The parser's interest labels (understand.ts), each with a name in planCopy.interests. */
const INTEREST_KEYS = ['Honey', 'Dates', 'Coffee', 'Spices', 'Crafts', 'Soap', 'Camels', 'Rides', 'Dunes', 'Falcons', 'Stars', 'Food', 'Sweets', 'Karak'] as const;
type InterestKey = (typeof INTEREST_KEYS)[number];

function isInterestKey(label: string): label is InterestKey {
  return (INTEREST_KEYS as readonly string[]).includes(label);
}

/** The planner reports matched words ("Matches your interests: woven, coffee."); show them as the visitor said them ("Crafts, Coffee"). */
function matchedFrom(reason: string, asked: Understood | null): string[] | undefined {
  const m = reason.match(/Matches your interests: ([^.]+)\./);
  if (!m) return undefined;
  const words = m[1].split(',').map((w) => w.trim().toLowerCase());
  const labels = (asked?.interests ?? []).filter((i) => i.terms.some((t) => words.includes(t))).map((i) => i.label);
  if (labels.length) return labels;
  const label = words.join(', ');
  return [label.charAt(0).toUpperCase() + label.slice(1)];
}

function partOfDay(iso: string): 'morning' | 'afternoon' | 'evening' {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Dubai' }).format(new Date(iso)));
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}

function mapsUrl(start: Start, stops: Location[]): string {
  const pt = (l: Location) => `${l.branch.coordinates.latitude},${l.branch.coordinates.longitude}`;
  const last = stops[stops.length - 1];
  const params = new URLSearchParams({ api: '1', destination: pt(last), travelmode: 'driving' });
  if (!start.mine) params.set('origin', `${start.lat},${start.lng}`);
  if (stops.length > 1) params.set('waypoints', stops.slice(0, -1).map(pt).join('|'));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/** The region and the places load once per page (discovery's useLocations); a fresh load asks for both again. */
function reloadPage() {
  window.location.reload();
}

/** No answer at all, or the planner itself failed (5xx): show the open places instead of a dead end. */
function isPlannerOutage(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 0 || err.status >= 500;
  return err instanceof TypeError;
}

// ---------- Voice input (Web Speech API, where the browser has it) ----------

interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

function useSpeechSupported(): boolean {
  return useSyncExternalStore(
    () => () => undefined,
    () => recognitionCtor() !== undefined,
    () => false,
  );
}

// ---------- Pieces ----------

type PickKey = 'meals' | 'sweets' | 'karak' | 'coffee' | 'camels' | 'dunes' | 'falcons' | 'stars' | 'dates' | 'honey' | 'crafts';
type Phrase = { en: string; ar: string };

/**
 * Tap-to-pick choices. Each adds its words to the plan text, in the app's language, so the AI and the offline planner
 * (understand.ts reads both languages) both read it.
 */
const PICKS: { title: 'eat' | 'do' | 'shop'; items: [label: PickKey, phrase: Phrase][] }[] = [
  {
    title: 'eat',
    items: [
      ['meals', { en: 'local food', ar: 'أكل شعبي' }],
      ['sweets', { en: 'sweets', ar: 'حلويات' }],
      ['karak', { en: 'karak', ar: 'كرك' }],
      ['coffee', { en: 'coffee', ar: 'قهوة' }],
    ],
  },
  {
    title: 'do',
    items: [
      ['camels', { en: 'camels', ar: 'إبل' }],
      ['dunes', { en: 'dune rides', ar: 'جولة في الكثبان' }],
      ['falcons', { en: 'falcons', ar: 'صقور' }],
      ['stars', { en: 'stargazing', ar: 'نجوم' }],
    ],
  },
  {
    title: 'shop',
    items: [
      ['dates', { en: 'dates', ar: 'تمر' }],
      ['honey', { en: 'honey', ar: 'عسل' }],
      ['crafts', { en: 'crafts', ar: 'حرف يدوية' }],
    ],
  },
];

function phraseRe(phrase: string): RegExp {
  return new RegExp(`(^|[\\s,،])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s,،.])`, 'i');
}

function InterestPicker({ text, setText }: { text: string; setText: (t: string) => void }) {
  const t = useT(planCopy);
  const { locale } = useLocale();
  const sep = locale === 'ar' ? '، ' : ', ';
  const toggle = (phrase: Phrase) => {
    const re = [phrase.en, phrase.ar].map(phraseRe).find((r) => r.test(text));
    if (re) {
      setText(text.replace(re, '$1').replace(/\s*[,،](\s*[,،])+/g, sep.trim()).replace(/^[\s,،]+|[\s,،]+$/g, '').replace(/\s{2,}/g, ' '));
    } else {
      const base = text.trim().replace(/[\s,،.]+$/, '');
      const add = locale === 'ar' ? phrase.ar : phrase.en;
      setText(base ? `${base}${sep}${add}` : add);
    }
  };
  return (
    <div className={p.picks}>
      {PICKS.map((g) => (
        <div key={g.title} className={p.pickRow} role="group" aria-label={t(`picks.${g.title}`)}>
          <span className={`${u.caption} ${u.muted} ${p.pickTitle}`}>{t(`picks.${g.title}`)}</span>
          <div className={p.pickChips}>
            {g.items.map(([label, phrase]) => (
              <button
                key={label}
                type="button"
                className={u.chip}
                aria-pressed={[phrase.en, phrase.ar].some((ph) => phraseRe(ph).test(text))}
                onClick={() => toggle(phrase)}
              >
                {t(`picks.${label}`)}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function UnderstoodChips({ u: und, text }: { u: Understood; text: string }) {
  const t = useT(planCopy);
  const f = useFormat();
  const { locale } = useLocale();
  if (!text.trim()) return null;
  /** "4 hours", "1 hour and 30 minutes", "45 minutes". */
  const spoken = (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return [h ? t('hours', { count: h }) : '', m ? t('minutes', { count: m }) : ''].filter(Boolean).join(t('and'));
  };
  const items: { key: string; label: string; ok: boolean }[] = [];
  if (und.people) items.push({ key: 'people', label: und.people === 1 ? t('justYou') : t('people', { count: und.people }), ok: true });
  if (und.kids) items.push({ key: 'kids', label: t('withKids'), ok: true });
  if (und.minutesStated) items.push({ key: 'time', label: spoken(und.minutes), ok: true });
  if (und.startStated) items.push({ key: 'start', label: t('from', { time: f.time(und.startsAt) }), ok: true });
  if (und.budgetMinor !== undefined) items.push({ key: 'budget', label: t('under', { amount: f.money(und.budgetMinor) }), ok: true });
  if (und.walking) items.push({ key: 'walk', label: t('onFoot'), ok: true });
  for (const i of und.interests) items.push({ key: i.label, label: locale === 'ar' && isInterestKey(i.label) ? t(`interests.${i.label}`) : i.label, ok: i.supported });
  if (!items.length) return <p className={`${u.caption} ${u.muted}`}>{t('addHint')}</p>;
  return (
    <div className={p.understood}>
      <span className={`${u.caption} ${u.muted}`}>{t('understood')}</span>
      <ul className={u.chips} aria-label={t('understood')}>
        {items.map((i) => (
          <li key={i.key} className={i.ok ? p.chipOk : p.chipMissing} title={i.ok ? undefined : t('notOnLiwa')}>
            {i.ok ? <IconCheck size={16} /> : null}
            {i.label}
            {!i.ok && <span className={u.srOnly}>{t('notOnLiwaShort')}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface StopCardProps {
  stop: RouteStop;
  loc: Location | undefined;
  index: number;
  active: boolean;
  asked: Understood | null;
  onSelect: () => void;
  /** The AI's tip for this stop, in the language it planned in. */
  note?: { text: string; locale: 'en' | 'ar' };
  /** Other open places of the same kind, to swap this stop for. */
  alternatives: Location[];
  onSwap: (businessId: string) => void;
  swapping: boolean;
}

function StopCard({ stop, loc, index, active, asked, onSelect, note, alternatives, onSwap, swapping }: StopCardProps) {
  const t = useT(planCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const [choosing, setChoosing] = useState(false);
  const name = loc ? businessName(loc.business, locale) : t('unknownBusiness');
  const ar = loc ? businessArabic(loc.business) : '';
  const matched = matchedFrom(stop.reason, asked)
    ?.map((l) => (locale === 'ar' && isInterestKey(l) ? t(`interests.${l}`) : l))
    .join(locale === 'ar' ? '، ' : ', ');
  const until = loc ? closesToday(loc.branch.hours, locale) : undefined;
  return (
    <li className={p.stopItem} style={{ animationDelay: `${index * 90 + 300}ms` }}>
      <button type="button" className={`${p.stop} ${active ? p.stopActive : ''}`} onClick={onSelect} aria-pressed={active}>
        <span className={p.stopPhotoWrap}>
          {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
          <img className={p.stopPhoto} src={photoUrl(loc ? businessPhoto(loc.business) : 'dunes', 'sm')} alt="" />
          <span className={p.stopNumber}>{index + 1}</span>
        </span>
        <span className={p.stopText}>
          <span className={`${u.caption} ${u.muted} ${u.tabular}`}>
            {t('visit', { time: f.time(stop.arrivalAt), minutes: stop.visitMinutes })}
          </span>
          <span className={p.stopName}>{name}</span>
          {ar && (
            <span className={`${u.arabic} ${p.stopArabic}`} lang="ar">
              {ar}
            </span>
          )}
          <span className={p.stopMeta}>{matched ?? (stop.reason.startsWith('Your pick') ? t('yourPick') : t('localFamily'))}</span>
          {note && (
            <span className={p.stopNote} lang={note.locale} dir={dirFor(note.locale)}>
              {note.text}
            </span>
          )}
          <span className={p.stopOpen}>
            <span className={u.openDot} />
            {until ? t('openUntil', { time: until }) : t('openWhile')}
          </span>
        </span>
      </button>
      {alternatives.length > 0 && (
        <div className={p.swap}>
          <button type="button" className={p.swapToggle} onClick={() => setChoosing((v) => !v)} aria-expanded={choosing} disabled={swapping}>
            <IconRefresh size={15} />
            {choosing ? t('keep') : t('swap')}
          </button>
          {choosing && (
            <ul className={p.swapList} aria-label={t('insteadOf', { name })}>
              {alternatives.map((alt) => (
                <li key={alt.business.id}>
                  <button
                    type="button"
                    className={p.swapChoice}
                    disabled={swapping}
                    onClick={() => {
                      setChoosing(false);
                      onSwap(alt.business.id);
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
                    <img src={photoUrl(businessPhoto(alt.business), 'sm')} alt="" />
                    <span>{businessName(alt.business, locale)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** The title in the other language, under the main one (the screen stays bilingual, like the passport). */
function OtherTitle({ className, style }: { className?: string; style?: CSSProperties }) {
  const { locale } = useLocale();
  return locale === 'ar' ? (
    <span className={className} style={style} lang="en" dir="ltr">
      Plan my day
    </span>
  ) : (
    <span className={`${u.arabic} ${className ?? ''}`} style={style} lang="ar" dir="rtl">
      خطّط يومك
    </span>
  );
}

// ---------- Page ----------

type Phase = 'ask' | 'planning' | 'route';
type Source = PlanResult['source'];
/** The caption above a route planned without the AI. */
type Note = 'fallback' | 'adjusted' | null;

export function PlanPage() {
  const params = useSearchParams();
  const { me } = useSession();
  const { locale } = useLocale();
  const tai = useT(planAiCopy);
  const t = useT(planCopy);
  const f = useFormat();
  const guide = useGuide();
  const aiAvailability = useAiAvailability();
  const aiEnabled = aiAvailability !== 'off';
  const { region, locations, loading, error: placesError } = useLocations();
  const desktop = useIsDesktop();
  const vh = useViewportHeight();
  const speech = useSpeechSupported();

  const [text, setText] = useState(params.get('q') ?? '');
  const [phase, setPhase] = useState<Phase>('ask');
  // The map drifts only until the visitor starts: a moving 3D map redraws every frame and makes typing and taps lag.
  const [engaged, setEngaged] = useState(false);
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const [asked, setAsked] = useState<Understood | null>(null);
  const [road, setRoad] = useState<Road | null>(null);
  const [start, setStart] = useState<Start>(LIWA_CITY);
  // From far away (say Abu Dhabi) the day is planned from Liwa City, after the drive in.
  const far = start.mine && kmBetween(start, LIWA_CITY) > FAR_KM;
  const planFrom: Start = far ? LIWA_CITY : start;
  const driveIn = far ? driveMinutesToLiwa(start) : 0;
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [tilted, setTilted] = useState(true);
  const [listening, setListening] = useState(false);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const recognition = useRef<Recognition | null>(null);
  const roadAbort = useRef<AbortController | null>(null);

  // The AI assistant (cust-ai).
  const [ai, setAi] = useState<PlanAi | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [mode, setMode] = useState<'ai' | 'manual'>('ai');
  const [source, setSource] = useState<Source | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [aiRunning, setAiRunning] = useState(false);
  const [planStep, setPlanStep] = useState<0 | 1 | 2>(0);
  const [slow, setSlow] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [outage, setOutage] = useState(false);
  const [lastRequest, setLastRequest] = useState<RouteRequestBody | null>(null);
  const aiAbort = useRef<AbortController | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  /** Only the latest planning run may change the screen (a late AI answer after "Plan without AI" is ignored). */
  const runId = useRef(0);

  const understood = useMemo(() => understand(text), [text]);
  const businesses = useMemo(() => uniqueBusinesses(locations), [locations]);
  const openNow = useMemo(() => businesses.filter((l) => l.branch.isOpenNow === true), [businesses]);
  const openCount = openNow.length;
  const padding = useMemo(() => sheetPadding(desktop, vh), [desktop, vh]);

  const byBranch = useMemo(() => new Map((locations ?? []).map((l) => [l.branch.id, l])), [locations]);
  const byBusiness = useMemo(() => new Map(businesses.map((l) => [l.business.id, l])), [businesses]);
  /** Each stop's own pin, looked up by id. A stop that left the map (closed or unpublished since) has none. */
  const stopPins = useMemo(
    () => (preview?.stops ?? []).map((s) => byBranch.get(s.branchId) ?? byBusiness.get(s.businessId)),
    [preview, byBranch, byBusiness],
  );
  /** The stops that still have a pin, in order (the road line and Google Maps directions). */
  const stopLocations = useMemo(() => stopPins.filter((l): l is Location => Boolean(l)), [stopPins]);
  const startTitle = start.place ? tai(`start.${start.place}`) : start.mine ? tai('start.mine') : start.label;

  const places: MapPlace[] = useMemo(() => {
    if (phase === 'route' && preview?.stops.length) {
      // Numbered by the stop's real position, so the map matches the cards even when a stop has no pin.
      const lastIndex = stopPins.length - 1;
      const stops = stopPins.flatMap((l, i) => (l ? [toPlace(l, { number: i + 1, finish: i === lastIndex })] : []));
      return [{ id: 'start', lng: start.lng, lat: start.lat, title: startTitle, photo: '', start: true, mine: start.mine }, ...stops];
    }
    return businesses.map((l) => toPlace(l, { dim: l.branch.isOpenNow !== true }));
  }, [phase, preview, stopPins, businesses, start, startTitle]);

  useEffect(() => () => recognition.current?.stop(), []);

  // Leaving the page stops an AI call in flight and its status timers.
  useEffect(
    () => () => {
      aiAbort.current?.abort();
      timers.current.forEach(clearTimeout);
    },
    [],
  );

  // A route handed over by the Liwa Guide ("Show on map"), a saved route, or this plan after signing in to save it.
  useEffect(() => {
    const restore = (handOffOnly: boolean) => {
      const r = loadPlanResult();
      if (!r) return;
      const from = params.get('from');
      const q = params.get('q');
      const wanted = handOffOnly
        ? r.source === 'guide'
        : (from === 'guide' && r.source === 'guide') || (from === 'saved' && r.source === 'saved') || (!!r.text && r.text === q);
      if (!wanted) return;
      runId.current++;
      aiAbort.current?.abort();
      setPreview(r.preview);
      setStart(r.start);
      setAi(r.ai ?? null);
      setAiPrompt(r.source === 'assistant' ? r.text : '');
      setSource(r.source);
      setNote(null);
      setAsked(r.ai?.understood ? toUnderstood(r.ai.understood) : r.source === 'local' ? understand(r.text) : null);
      if (r.source === 'assistant' || r.source === 'local') setText(r.text);
      setLastRequest(null);
      setSaved('idle');
      setSelected(null);
      setOutage(false);
      setDeclined(false);
      setError('');
      setPhase('route');
      setExpanded(false);
    };
    restore(false);
    const onHandOff = () => restore(true);
    window.addEventListener(PLAN_HANDOFF_EVENT, onHandOff);
    return () => window.removeEventListener(PLAN_HANDOFF_EVENT, onHandOff);
  }, [params]);

  function listen() {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const r = new Ctor();
    r.lang = /[؀-ۿ]/.test(text) ? 'ar-AE' : 'en-US';
    r.interimResults = true;
    const before = text.trim();
    r.onresult = (e) => {
      const heard = Array.from(e.results)
        .map((res) => res[0]?.transcript ?? '')
        .join('');
      setText(before ? `${before} ${heard}` : heard);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    recognition.current = r;
    setListening(true);
    r.start();
  }

  function toggleMyLocation() {
    if (start.mine) {
      setStart(LIWA_CITY);
      return;
    }
    if (!('geolocation' in navigator)) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setStart({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'Your location', mine: true, place: 'mine' });
      },
      () => {
        setLocating(false);
        setError(t('locationError'));
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    );
  }

  function stopTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setAiRunning(false);
    setPlanStep(0);
    setSlow(false);
  }

  /** The planner request for the visitor's own words (the original, AI-free path). */
  function localRequest(und: Understood, withoutInterests: boolean, regionId: string): RouteRequestBody {
    return {
      regionId,
      start: { latitude: planFrom.lat, longitude: planFrom.lng },
      startsAt: afterDrive(und.startsAt, driveIn),
      availableMinutes: und.minutes,
      interests: withoutInterests ? [] : plannerInterests(und),
      travelMode: und.walking ? 'WALKING' : 'DRIVING',
      ...(und.budgetMinor !== undefined ? { budgetMinor: und.budgetMinor } : {}),
    };
  }

  function beginRun(): number {
    const id = ++runId.current;
    setPhase('planning');
    setError('');
    setDeclined(false);
    setOutage(false);
    setSelected(null);
    setSaved('idle');
    setRoad(null);
    return id;
  }

  /** POST /v1/routes/preview: the deterministic planner, no AI. */
  async function runLocal(body: RouteRequestBody, opts: { asked: Understood | null; note: Note }) {
    const id = beginRun();
    try {
      const res = await api.post<{ data: RoutePreview }>('/routes/preview', body);
      if (id !== runId.current) return;
      setPreview(res.data);
      setAi(null);
      setSource('local');
      setNote(opts.note);
      setAsked(opts.asked);
      setLastRequest(body);
      setPhase('route');
      setExpanded(false);
      savePlanResult({ v: 1, source: 'local', createdAt: nowMs(), text, start, preview: res.data });
    } catch (err) {
      if (id !== runId.current) return;
      if (isPlannerOutage(err)) {
        setPreview(null);
        setAi(null);
        setSource(null);
        setOutage(true);
        setPhase('route');
        return;
      }
      setError(errorMessage(err));
      setPhase('ask');
    }
  }

  async function plan(withoutInterests = false) {
    if (!region) return;
    const prompt = text.trim();

    if (withoutInterests && ai?.understood) {
      await runLocal(requestFromUnderstood(ai.understood, region.id, planFrom, { interests: [] }), {
        asked: { ...toUnderstood(ai.understood), interests: [] },
        note: 'adjusted',
      });
      return;
    }

    const wantsAi = !withoutInterests && mode === 'ai' && aiEnabled && prompt.length > 0;
    if (!wantsAi || isAiDown()) {
      const und = understand(text);
      // The guide is resting after an outage: plan without it, and say so (F6).
      await runLocal(localRequest(und, withoutInterests, region.id), { asked: und, note: wantsAi ? 'fallback' : null });
      return;
    }

    const id = beginRun();
    setAsked(understand(text));
    setAiRunning(true);
    timers.current.push(
      setTimeout(() => setPlanStep(1), 4000),
      setTimeout(() => setPlanStep(2), 10_000),
      setTimeout(() => setSlow(true), 25_000),
    );
    const controller = new AbortController();
    aiAbort.current = controller;
    const aiLocale = detectLocale(prompt, locale);
    try {
      const result = await planWithAssistant(
        {
          regionId: region.id,
          start: { latitude: planFrom.lat, longitude: planFrom.lng },
          // The guide plans in Liwa; from far away it is told when the visitor gets there.
          prompt: far ? `${prompt.slice(0, 900)}. I am driving in and reach Liwa City around ${clockIn(driveIn)}.` : prompt.slice(0, 1000),
          locale: aiLocale,
        },
        { signal: controller.signal },
      );
      if (id !== runId.current) return;
      stopTimers();
      const aiState: PlanAi = {
        summary: result.summary,
        stopNotes: result.stopNotes ?? [],
        followUps: result.followUps ?? [],
        understood: result.understood ?? null,
        locale: aiLocale,
      };
      setPreview(result.route);
      setAi(aiState);
      setAiPrompt(prompt);
      setSource('assistant');
      setNote(null);
      setAsked(result.understood ? toUnderstood(result.understood) : understand(text));
      setLastRequest(null);
      setPhase('route');
      setExpanded(false);
      savePlanResult({ v: 1, source: 'assistant', createdAt: nowMs(), text, start, preview: result.route, ai: aiState });
    } catch (err) {
      if (id !== runId.current) return;
      stopTimers();
      const failure = err instanceof AiCallError ? err.failure : 'other';
      if (failure === 'aborted') return;
      if (err instanceof AiCallError && err.marksDown) markAiDown();
      if (failure === 'declined') {
        setDeclined(true);
        setPhase('ask');
        return;
      }
      // Off, resting, slow, too many requests or unreachable: plan without the AI and say so.
      const und = understand(text);
      await runLocal(localRequest(und, false, region.id), { asked: und, note: 'fallback' });
    } finally {
      if (aiAbort.current === controller) aiAbort.current = null;
    }
  }

  /** "Plan without AI": from the slow state or after the AI declined. */
  function planWithoutAi() {
    if (!region) return;
    aiAbort.current?.abort();
    stopTimers();
    const und = understand(text);
    void runLocal(localRequest(und, false, region.id), { asked: und, note: 'fallback' });
  }

  /** F3: the AI's reading back in the visitor's box, planned next time without the AI. */
  function adjust() {
    setText(ai?.understood ? describeUnderstood(ai.understood) : aiPrompt || text);
    setMode('manual');
    setDeclined(false);
    setError('');
    setPhase('ask');
    setExpanded(true);
  }

  /** R-1: the same plan with one stop fewer (FE-026 "route can be shortened"). */
  const shortenRequest = (): RouteRequestBody | null => {
    if (!region || !preview || preview.stops.length < 2) return null;
    const maxStops = preview.stops.length - 1;
    if (source === 'assistant') return ai?.understood ? requestFromUnderstood(ai.understood, region.id, planFrom, { maxStops }) : null;
    if (source === 'local') return lastRequest ? refreshRequest(lastRequest, { maxStops }) : { ...localRequest(understand(text), false, region.id), maxStops };
    return null;
  };

  function fewerStops() {
    const body = shortenRequest();
    if (!body) return;
    void runLocal(body, { asked, note: source === 'assistant' ? 'adjusted' : note });
  }

  /** Open places not on the route to swap this stop for: the same category first, then the same kind, then the rest. */
  function alternativesFor(businessId: string): Location[] {
    const here = businesses.find((l) => l.business.id === businessId);
    if (!here || !preview) return [];
    const onRoute = new Set(preview.stops.map((s) => s.businessId));
    const rank = (l: Location) =>
      l.business.category === here.business.category ? 0 : kindOf(l.business.category) === kindOf(here.business.category) ? 1 : 2;
    return businesses
      .filter((l) => !onRoute.has(l.business.id) && l.branch.isOpenNow !== false)
      .sort((x, y) => rank(x) - rank(y))
      .slice(0, 5);
  }

  /** Swap: the same plan, keeping the other stops, with the visitor's pick instead of this one. */
  function swapStop(oldId: string, newId: string) {
    if (!region || !preview) return;
    const base =
      lastRequest ??
      (source === 'assistant' && ai?.understood ? requestFromUnderstood(ai.understood, region.id, planFrom) : localRequest(understand(text), false, region.id));
    const keep = preview.stops.map((s) => s.businessId).filter((id) => id !== oldId);
    const avoid = [...new Set([...(base.avoidBusinessIds ?? []), oldId])].filter((id) => id !== newId).slice(-20);
    const body = refreshRequest(base, {
      preferBusinessIds: [...keep, newId].slice(0, 8),
      avoidBusinessIds: avoid,
      maxStops: Math.max(1, Math.min(8, preview.stops.length)),
    });
    void runLocal(body, { asked, note: 'adjusted' });
  }

  function askGuideNext(question: string) {
    if (!ai) return;
    const seed = aiPrompt ? [{ role: 'user' as const, text: aiPrompt }, { role: 'assistant' as const, text: ai.summary }] : undefined;
    guide.open({ seed, question, locale: ai.locale });
  }

  // Road line for the planned stops.
  useEffect(() => {
    if (phase !== 'route' || !stopLocations.length) return;
    roadAbort.current?.abort();
    const controller = new AbortController();
    roadAbort.current = controller;
    const stopPoints = stopLocations.map((l) => [l.branch.coordinates.longitude, l.branch.coordinates.latitude] as [number, number]);
    const startPoint: [number, number] = [start.lng, start.lat];
    // The road router gets the visitor's position rounded to about 100 m: enough to find the road they are on.
    const routerStart: [number, number] = start.mine ? [Number(start.lng.toFixed(3)), Number(start.lat.toFixed(3))] : startPoint;
    roadBetween([routerStart, ...stopPoints], controller.signal)
      .then((r) => {
        if (controller.signal.aborted) return;
        setRoad(start.mine ? { ...r, line: [startPoint, ...r.line] } : r);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [phase, stopLocations, start]);

  async function save() {
    if (!preview) return;
    setSaved('saving');
    setError('');
    try {
      await api.post('/me/routes', { previewId: preview.id }, { idempotencyKey: newIdempotencyKey() });
      setSaved('saved');
    } catch (err) {
      setError(saveErrorMessage(err));
      setSaved('idle');
    }
  }

  function saveErrorMessage(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.status === 401) return tai('save.sessionRequired');
      if (err.status === 404 || err.status === 410) return tai('save.expired');
      if (err.status === 409) return tai('save.changed');
      if (err.status === 429) return tai('save.tooMany');
      if (err.status === 0) return tai('save.network');
      return tai('save.generic');
    }
    if (err instanceof TypeError) return tai('save.network');
    return errorMessage(err) || tai('save.generic');
  }

  const stops = preview?.stops ?? [];
  const first = stops[0];
  const last = stops[stops.length - 1];
  // A route from the chat or a saved route has no words of the visitor's to read: the preview itself says the mode.
  const walking = asked ? asked.walking : !!preview && isWalkingRoute(preview);
  const travelMode = walking ? 'WALKING' : 'DRIVING';
  /** An interest as words in a sentence ("honey and dates", "العسل والتمر"). */
  const interestWords = (label: string) => (isInterestKey(label) ? t(`interests.${label}`) : label.toLowerCase());
  const km = routeKm(road, far);
  const missing = (asked?.interests ?? []).filter((i) => !i.supported);
  const routeLine = phase === 'route' && stops.length ? (road?.line ?? null) : null;
  const showAiBlock = ai !== null && source === 'assistant';
  const canAskNext = ai !== null && source === 'assistant' && guide.available && aiAvailability === 'on';
  const statusText = planStep === 2 ? tai('status.timing') : planStep === 1 ? tai('status.checking') : tai('status.reading');
  const signInNext = source === 'guide' ? '/plan?from=guide' : `/plan?q=${encodeURIComponent(text)}`;

  // ---------- Overlays on the map ----------

  const overlay =
    phase === 'route' ? (
      <div className={p.mapTop}>
        <button type="button" className={u.iconButton} onClick={() => setPhase('ask')} aria-label={tai('changePlan')}>
          <IconChevronLeft size={22} />
        </button>
        {first && <span className={`${u.chip} ${u.chipFrost} ${p.mapTitle}`}>{t(`part.${partOfDay(first.arrivalAt)}`)}</span>}
        <button type="button" className={u.iconButton} onClick={() => setTilted((t) => !t)} aria-pressed={tilted} aria-label={tilted ? t('flatMap') : t('map3d')}>
          {tilted ? <span className={p.toggleText}>2D</span> : <IconCube size={20} />}
        </button>
      </div>
    ) : (
      <div className={p.mapHero}>
        <div className={p.heroText}>
          <h1 className={p.heroTitle}>{t('title')}</h1>
          <OtherTitle className={p.heroArabic} />
          <span className={`${u.chip} ${u.chipFrost} ${p.heroChip}`}>
            {loading ? (
              <>
                <span className={u.openDot} />
                {t('checkingOpen')}
              </>
            ) : placesError ? (
              <>
                <IconInfo size={16} />
                {tai('placesError')}
              </>
            ) : (
              <>
                <span className={u.openDot} />
                {t('openNow', { count: openCount })}
              </>
            )}
          </span>
        </div>
        <Link href="/" className={u.iconButton} aria-label={t('close')}>
          <IconClose size={20} />
        </Link>
      </div>
    );

  // ---------- Sheet content ----------

  const followUpChips = (list: string[]) =>
    canAskNext && list.length > 0 ? (
      <div className={p.askNext}>
        <span className={`${u.caption} ${u.muted}`}>{tai('askNext')}</span>
        <div className={p.followUps} role="group" aria-label={tai('askNext')}>
          {/* Shown without the seed's "Demo " prefix; the server's own words go to the guide. */}
          {list.map((q) => (
            <button key={q} type="button" className={`${u.chip} ${p.followUp}`} onClick={() => askGuideNext(q)} lang={ai?.locale} dir={ai ? dirFor(ai.locale) : undefined}>
              <IconSparkle size={14} />
              {displayText(q)}
            </button>
          ))}
        </div>
      </div>
    ) : null;

  const aiBlock = ({ chips, adjustLink }: { chips: boolean; adjustLink: boolean }) =>
    ai ? (
      <div className={p.aiBlock}>
        <span className={p.aiLabel}>
          <IconSparkle size={16} />
          {tai('aiLabel')}
        </span>
        <p className={p.aiText} lang={ai.locale} dir={dirFor(ai.locale)}>
          {displayText(ai.summary)}
        </p>
        {chips && asked && <UnderstoodChips u={asked} text="·" />}
        {adjustLink && (
          <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={adjust}>
            {tai('adjust')}
          </button>
        )}
      </div>
    ) : null;

  const ask = (
    <div className={p.ask}>
      <div className={p.desktopTitle}>
        <h1 className={u.display}>{t('title')}</h1>
        <OtherTitle className={u.muted} style={{ fontSize: '1.1rem' }} />
      </div>
      {aiEnabled && mode === 'manual' && (
        <div className={p.modeRow}>
          <span className={`${u.caption} ${u.muted}`}>{tai('planningWithoutAi')}</span>
          <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={() => setMode('ai')}>
            <IconSparkle size={16} />
            {tai('useGuide')}
          </button>
        </div>
      )}
      <InterestPicker text={text} setText={setText} />

      <div className={p.composer}>
        <label htmlFor="plan-text" className={u.srOnly}>
          {t('composerLabel')}
        </label>
        <textarea
          id="plan-text"
          className={p.textarea}
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => !desktop && setExpanded(true)}
          placeholder={t('placeholder')}
          maxLength={1000}
          dir="auto"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void plan();
          }}
        />
        <div className={p.composerFoot}>
          <span className={`${u.caption} ${u.muted}`}>{speech ? t('typeOrSpeak') : t('type')}</span>
          {speech && (
            <button type="button" className={`${p.mic} ${listening ? p.micOn : ''}`} onClick={listen} aria-pressed={listening} aria-label={listening ? t('micStop') : t('micStart')}>
              <IconMic size={20} />
            </button>
          )}
        </div>
      </div>

      {!text.trim() && (
        <div className={p.examples}>
          <span className={`${u.caption} ${u.muted}`}>{t('tryOne')}</span>
          {(['family', 'couple', 'solo'] as const).map((k) => t(`examples.${k}`)).map((ex) => (
            <button key={ex} type="button" className={p.example} onClick={() => setText(ex)}>
              {ex}
            </button>
          ))}
        </div>
      )}

      <UnderstoodChips u={understood} text={text} />

      <div className={p.startRow}>
        <span className={`${u.caption} ${u.muted}`}>{t('startFrom')}</span>
        <div className={u.chips}>
          <button type="button" className={u.chip} aria-pressed={!start.mine} onClick={() => setStart(LIWA_CITY)}>
            <IconPin size={16} />
            {tai('start.city')}
          </button>
          <button type="button" className={u.chip} aria-pressed={start.mine} onClick={toggleMyLocation} disabled={locating}>
            <IconNavigate size={16} />
            {locating ? t('finding') : t('myLocation')}
          </button>
        </div>
      </div>

      {declined && (
        <div className={p.declined}>
          <p className={u.error} role="alert">
            {tai('declined')}
          </p>
          <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={planWithoutAi}>
            {tai('planWithoutAi')}
          </button>
        </div>
      )}

      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}

      {/* Only the pins failed: planning still works (the footer covers the case where nothing loaded). */}
      {placesError && region && (
        <div className={p.declined}>
          <p className={u.error} role="alert">
            {tai('mapError')}
          </p>
          <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={reloadPage}>
            <IconRefresh size={16} />
            {tai('tryAgain')}
          </button>
        </div>
      )}

      {me && (
        <Link href="/plan/saved" className={`${u.textButton} ${p.inlineAction}`}>
          <IconRoute size={16} />
          {tai('savedRoutes')}
        </Link>
      )}
    </div>
  );

  const askFooter = placesError && !region ? (
    // Nothing to plan with: say so where the plan button would be, and make trying again the one action.
    <div className={p.footerStack}>
      <p className={u.error} role="alert">
        {tai('loadError')}
      </p>
      <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={reloadPage}>
        <IconRefresh size={20} />
        {tai('tryAgain')}
      </button>
    </div>
  ) : (
    <div className={p.footerStack}>
      <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={() => void plan()} disabled={!region || phase === 'planning'}>
        {phase === 'planning' ? (
          <>
            <span className={p.spinner} aria-hidden="true" />
            {t('planning')}
          </>
        ) : (
          <>
            <IconRoute size={20} />
            {t('planRoute')}
          </>
        )}
      </button>
      {phase === 'planning' && aiRunning ? (
        <div className={p.planStatus} aria-live="polite">
          <span className={`${u.caption} ${u.muted}`}>{slow ? tai('slow') : statusText}</span>
          {slow && (
            <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={planWithoutAi}>
              {tai('planWithoutAi')}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );

  const sourceCaption =
    source === 'guide' ? (
      <div className={p.sourceRow}>
        <span className={`${u.caption} ${u.muted} ${p.sourceText}`}>
          <IconSparkle size={14} />
          {tai('fromChat')}
        </span>
        {guide.available && aiAvailability === 'on' && (
          <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={() => guide.open()}>
            {tai('backToChat')}
          </button>
        )}
      </div>
    ) : source === 'saved' ? (
      <p className={`${u.caption} ${u.muted}`}>{tai('fromSaved')}</p>
    ) : note ? (
      <p className={`${u.caption} ${u.muted}`}>{note === 'fallback' ? tai('fallback') : tai('adjusted')}</p>
    ) : null;

  const canShorten = stops.length > 1 && !!region && ((source === 'assistant' && !!ai?.understood) || source === 'local');

  const routeView = outage ? (
    <div className={p.route}>
      <h2 className={u.title}>{tai('outageTitle')}</h2>
      <p className={u.notice} role="status">
        <IconInfo size={18} />
        <span>{openNow.length ? tai('outage') : tai('outageNoneOpen')}</span>
      </p>
      {openNow.length > 0 && (
        <ul className={p.outageList}>
          {openNow.map((l) => (
            <li key={l.business.id}>
              <a
                className={p.outageRow}
                href={directionsUrl(l.branch.coordinates.latitude, l.branch.coordinates.longitude)}
                target="_blank"
                rel="noreferrer"
                aria-label={tai('directions', { name: businessName(l.business, locale) })}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
                <img className={p.outagePhoto} src={photoUrl(businessPhoto(l.business), 'sm')} alt="" />
                <span className={p.stopText}>
                  <span className={p.stopName}>{businessName(l.business, locale)}</span>
                  {businessArabic(l.business) && (
                    <span className={`${u.arabic} ${p.stopArabic}`} lang="ar">
                      {businessArabic(l.business)}
                    </span>
                  )}
                  {/* "Open until 9:00 PM" / "مفتوح حتى 9:00 م" (discovery's shared, bilingual open state). */}
                  <OpenState branch={l.branch} className={p.stopOpen} />
                </span>
                <IconNavigate size={20} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : preview && stops.length > 0 ? (
    <div className={p.route}>
      {sourceCaption}
      {showAiBlock && aiBlock({ chips: true, adjustLink: true })}
      <div className={p.summary}>
        <h2 className={u.title}>
          {t('stopsSummary', { count: stops.length, from: f.time(first.arrivalAt), to: f.time(last.departureAt) })}
        </h2>
        <p className={p.summaryLine}>
          {walking ? <IconWalk size={18} /> : <IconCar size={18} />}
          <span>
            {preview.estimatedTravelSeconds !== undefined
              ? t(`travel.${travelMode}`, { time: f.duration(preview.estimatedTravelSeconds) })
              : t(`mostly.${travelMode}`)}
            {km ? t('km', { km }) : ''}
            {preview.estimatedSpendMinor > 0 ? t('spend', { amount: f.money(preview.estimatedSpendMinor) }) : ''}
          </span>
        </p>
      </div>

      {far && (
        <p className={p.driveIn}>
          <IconCar size={18} />
          <span>
            {t('driveIn', { duration: f.duration(driveIn * 60), time: f.time(inMinutes(driveIn)) })}
          </span>
        </p>
      )}

      <ol className={p.stops} aria-label={t('stopsInOrder')}>
        {stops.map((st, i) => {
          const tip = showAiBlock ? ai?.stopNotes.find((n) => n.branchId === st.branchId)?.note : undefined;
          return (
            <StopCard
              key={st.branchId}
              stop={st}
              loc={stopPins[i]}
              index={i}
              active={selected === st.businessId}
              asked={asked}
              onSelect={() => setSelected((cur) => (cur === st.businessId ? null : st.businessId))}
              note={tip && ai ? { text: displayText(tip), locale: ai.locale } : undefined}
              alternatives={alternativesFor(st.businessId)}
              onSwap={(id) => swapStop(st.businessId, id)}
              swapping={phase === 'planning'}
            />
          );
        })}
      </ol>

      {(selected || canShorten) && (
        <div className={p.routeTools}>
          {selected && (
            <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={() => setSelected(null)}>
              {t('showWhole')}
            </button>
          )}
          {canShorten && (
            <button type="button" className={`${u.textButton} ${p.inlineAction}`} onClick={fewerStops} aria-label={tai('fewerStopsLabel')}>
              {tai('fewerStops')}
            </button>
          )}
        </div>
      )}

      {missing.length > 0 && (
        <p className={u.notice}>
          <IconInfo size={18} />
          <span>{t('notOnLiwaList', { list: missing.map((m) => interestWords(m.label)).join(t('and')) })}</span>
        </p>
      )}

      <details className={p.how}>
        <summary>{t('how')}</summary>
        <ul>
          <li>{t('everyOpen')}</li>
          {preview.warnings.map((w) => {
            const code = warningCode(w);
            return <li key={w}>{code ? t(`warnings.${code}`) : w.replace(/^[A-Z_]+:\s*/, '')}</li>;
          })}
        </ul>
      </details>

      {showAiBlock && ai && followUpChips(ai.followUps)}

      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}
    </div>
  ) : ai && source === 'assistant' ? (
    <div className={p.route}>
      <h2 className={u.title}>{tai('nothingFits')}</h2>
      {aiBlock({ chips: false, adjustLink: false })}
      <div className={p.actionsWrap}>
        <button type="button" className={u.btn} onClick={adjust}>
          {tai('adjust')}
        </button>
        <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => void plan(true)}>
          {tai('planWithoutInterests')}
        </button>
      </div>
      {followUpChips(ai.followUps)}
    </div>
  ) : preview ? (
    <div className={p.route}>
      {sourceCaption}
      <h2 className={u.title}>{tai('nothingFits')}</h2>
      <p className={u.muted}>
        {t('noneFitsBody', {
          what:
            asked?.interests
              .filter((i) => i.supported)
              .map((i) => interestWords(i.label))
              .join(t('and')) || t('yourPlan'),
        })}
      </p>
      <div className={u.row}>
        <button type="button" className={u.btn} onClick={() => void plan(true)}>
          {tai('planWithoutInterests')}
        </button>
        <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => setPhase('ask')}>
          {tai('changePlan')}
        </button>
      </div>
    </div>
  ) : null;

  const routeFooter = outage ? (
    <div className={p.routeActions}>
      <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={() => void plan()} disabled={!region}>
        {tai('tryAgain')}
      </button>
      <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => setPhase('ask')}>
        {tai('changePlan')}
      </button>
    </div>
  ) : preview && stops.length > 0 ? (
    <div className={p.routeActions}>
      {/* Directions need at least one stop that is still on the map. */}
      {stopLocations.length > 0 && (
        <a className={`${u.btn} ${u.btnBlock}`} href={mapsUrl(start, stopLocations)} target="_blank" rel="noreferrer">
          <IconNavigate size={18} />
          {t('startRoute')}
        </a>
      )}
      {source === 'saved' ? null : me ? (
        <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => void save()} disabled={saved !== 'idle'}>
          {saved === 'saved' ? t('saved') : saved === 'saving' ? t('saving') : t('save')}
        </button>
      ) : (
        <Link className={`${u.btn} ${u.btnSecondary}`} href={`/sign-in?next=${encodeURIComponent(signInNext)}`}>
          {t('signInToSave')}
        </Link>
      )}
    </div>
  ) : undefined;

  return (
    <div className={p.screen} onPointerDownCapture={() => setEngaged(true)} onKeyDownCapture={() => setEngaged(true)}>
      <LiwaMap
        className={p.map}
        places={places}
        selectedId={selected}
        onSelect={(id) => id !== 'start' && setSelected(id)}
        route={routeLine}
        padding={padding}
        tilted={tilted}
        drift={phase === 'ask' && !engaged}
        label={t('mapLabel')}
      />
      {overlay}
      <MapSheet
        label={phase === 'route' ? t('yourRoute') : t('title')}
        expanded={expanded}
        onExpandedChange={setExpanded}
        footer={phase === 'route' ? routeFooter : askFooter}
      >
        {phase === 'route' ? routeView : ask}
      </MapSheet>
    </div>
  );
}
