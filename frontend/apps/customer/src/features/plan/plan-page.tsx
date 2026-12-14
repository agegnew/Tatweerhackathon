'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, errorMessage, newIdempotencyKey } from '@/core/api';
import { clock, closesToday, duration, money } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl } from '@/core/photos';
import { useSession } from '@/core/session';
import { IconCar, IconCheck, IconChevronLeft, IconClose, IconCube, IconInfo, IconMic, IconNavigate, IconPin, IconRoute, IconWalk } from '@/core/ui/icons';
import { MapSheet, sheetPadding } from '@/core/ui/map-sheet';
import u from '@/core/ui/ui.module.css';
import { useIsDesktop, useViewportHeight } from '@/core/use-media';
import { businessName, toPlace, uniqueBusinesses, useLocations, type Location } from '@/features/discovery';
import { LiwaMap, type MapPlace } from '@/features/map';
import p from './plan.module.css';
import { roadBetween, type Road } from './road';
import { EXAMPLES, plannerInterests, understand, type Understood } from './understand';

interface RouteStop {
  branchId: string;
  businessId: string;
  arrivalAt: string;
  departureAt: string;
  travelSeconds?: number;
  visitMinutes: number;
  estimatedSpendMinor: number;
  reason: string;
}

interface RoutePreview {
  id: string;
  stops: RouteStop[];
  estimatedTravelSeconds?: number;
  estimatedSpendMinor: number;
  travelEstimateStatus: 'AVAILABLE' | 'UNAVAILABLE';
  warnings: string[];
  expiresAt: string;
}

interface Start {
  lat: number;
  lng: number;
  label: string;
  /** The visitor's own position: never sent to the road router (see road.ts). */
  mine: boolean;
}

/** Liwa City (Mezaira'a), where the festival and most visitors begin. */
const LIWA_CITY: Start = { lat: 23.1386, lng: 53.7872, label: 'Liwa City', mine: false };

const WARNINGS: Record<string, string> = {
  TRAVEL_ESTIMATE_STRAIGHT_LINE: 'Travel times are estimates from the distance between places, not live traffic.',
  OPENING_HOURS_CHECKED: 'Opening hours were checked just now, and each visit plans about 20 minutes. Check again before you set off.',
  SPEND_ESTIMATE: 'Spend is estimated from the lowest listed price that matches what you asked for. It is not a price promise.',
};

function friendlyWarning(w: string): string {
  const code = w.split(':')[0];
  return WARNINGS[code] ?? w.replace(/^[A-Z_]+:\s*/, '');
}

/** The planner reports matched words ("Matches your interests: woven, coffee."); show them as the visitor said them ("Crafts, Coffee"). */
function matchedFrom(reason: string, asked: Understood | null): string | undefined {
  const m = reason.match(/Matches your interests: ([^.]+)\./);
  if (!m) return undefined;
  const words = m[1].split(',').map((w) => w.trim().toLowerCase());
  const labels = (asked?.interests ?? []).filter((i) => i.terms.some((t) => words.includes(t))).map((i) => i.label);
  if (labels.length) return labels.join(', ');
  const label = words.join(', ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function partOfDay(iso: string): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Dubai' }).format(new Date(iso)));
  if (h < 12) return 'Your morning';
  if (h < 17) return 'Your afternoon';
  return 'Your evening';
}

function mapsUrl(start: Start, stops: Location[]): string {
  const pt = (l: Location) => `${l.branch.coordinates.latitude},${l.branch.coordinates.longitude}`;
  const last = stops[stops.length - 1];
  const params = new URLSearchParams({ api: '1', destination: pt(last), travelmode: 'driving' });
  if (!start.mine) params.set('origin', `${start.lat},${start.lng}`);
  if (stops.length > 1) params.set('waypoints', stops.slice(0, -1).map(pt).join('|'));
  return `https://www.google.com/maps/dir/?${params.toString()}`;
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

/** "4 hours", "1 hour 30 minutes", "45 minutes". */
function spoken(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hours = h ? `${h} ${h === 1 ? 'hour' : 'hours'}` : '';
  const mins = m ? `${m} minutes` : '';
  return [hours, mins].filter(Boolean).join(' ');
}

function UnderstoodChips({ u: und, text }: { u: Understood; text: string }) {
  if (!text.trim()) return null;
  const items: { key: string; label: string; ok: boolean }[] = [];
  if (und.people) items.push({ key: 'people', label: und.people === 1 ? 'Just you' : `${und.people} people`, ok: true });
  if (und.kids) items.push({ key: 'kids', label: 'With kids', ok: true });
  if (und.minutesStated) items.push({ key: 'time', label: spoken(und.minutes), ok: true });
  if (und.startStated) items.push({ key: 'start', label: `From ${clock(und.startsAt)}`, ok: true });
  if (und.budgetMinor !== undefined) items.push({ key: 'budget', label: `Under ${money(und.budgetMinor)}`, ok: true });
  if (und.walking) items.push({ key: 'walk', label: 'On foot', ok: true });
  for (const i of und.interests) items.push({ key: i.label, label: i.label, ok: i.supported });
  if (!items.length) return <p className={`${u.caption} ${u.muted}`}>Add how long you have, when you start, or what you love, like honey or coffee.</p>;
  return (
    <div className={p.understood}>
      <span className={`${u.caption} ${u.muted}`}>What we understood</span>
      <ul className={u.chips} aria-label="What we understood">
        {items.map((i) => (
          <li key={i.key} className={i.ok ? p.chipOk : p.chipMissing} title={i.ok ? undefined : 'Not on Liwa yet, so it cannot be part of a route'}>
            {i.ok ? <IconCheck size={16} /> : null}
            {i.label}
            {!i.ok && <span className={u.srOnly}>, not on Liwa yet</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StopCard({ stop, loc, index, active, asked, onSelect }: { stop: RouteStop; loc: Location | undefined; index: number; active: boolean; asked: Understood | null; onSelect: () => void }) {
  const name = loc ? businessName(loc.business) : 'Liwa business';
  const ar = loc ? businessArabic(loc.business) : '';
  const matched = matchedFrom(stop.reason, asked);
  const until = loc ? closesToday(loc.branch.hours) : undefined;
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
            {clock(stop.arrivalAt)}, {stop.visitMinutes} min
          </span>
          <span className={p.stopName}>{name}</span>
          {ar && (
            <span className={`${u.arabic} ${p.stopArabic}`} lang="ar">
              {ar}
            </span>
          )}
          <span className={p.stopMeta}>{matched ?? 'Local family business'}</span>
          <span className={p.stopOpen}>
            <span className={u.openDot} />
            {until ? `Open until ${until}` : 'Open while you are there'}
          </span>
        </span>
      </button>
    </li>
  );
}

// ---------- Page ----------

type Phase = 'ask' | 'planning' | 'route';

export function PlanPage() {
  const params = useSearchParams();
  const { me } = useSession();
  const { region, locations, loading } = useLocations();
  const desktop = useIsDesktop();
  const vh = useViewportHeight();
  const speech = useSpeechSupported();

  const [text, setText] = useState(params.get('q') ?? '');
  const [phase, setPhase] = useState<Phase>('ask');
  const [preview, setPreview] = useState<RoutePreview | null>(null);
  const [asked, setAsked] = useState<Understood | null>(null);
  const [road, setRoad] = useState<Road | null>(null);
  const [start, setStart] = useState<Start>(LIWA_CITY);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [tilted, setTilted] = useState(true);
  const [listening, setListening] = useState(false);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const recognition = useRef<Recognition | null>(null);
  const roadAbort = useRef<AbortController | null>(null);

  const understood = useMemo(() => understand(text), [text]);
  const businesses = useMemo(() => uniqueBusinesses(locations), [locations]);
  const openCount = businesses.filter((l) => l.branch.isOpenNow !== false).length;
  const padding = useMemo(() => sheetPadding(desktop, vh), [desktop, vh]);

  const byBranch = useMemo(() => new Map((locations ?? []).map((l) => [l.branch.id, l])), [locations]);
  const byBusiness = useMemo(() => new Map(businesses.map((l) => [l.business.id, l])), [businesses]);
  const stopLocations = useMemo(
    () => (preview?.stops ?? []).map((s) => byBranch.get(s.branchId) ?? byBusiness.get(s.businessId)).filter((l): l is Location => Boolean(l)),
    [preview, byBranch, byBusiness],
  );

  const places: MapPlace[] = useMemo(() => {
    if (phase === 'route' && preview?.stops.length) {
      const stops = stopLocations.map((l, i) => toPlace(l, { number: i + 1 }));
      return [{ id: 'start', lng: start.lng, lat: start.lat, title: start.mine ? 'You' : start.label, photo: '', start: true }, ...stops];
    }
    return businesses.map((l) => toPlace(l, { dim: l.branch.isOpenNow === false }));
  }, [phase, preview, stopLocations, businesses, start]);

  useEffect(() => () => recognition.current?.stop(), []);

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
        setStart({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'Your location', mine: true });
      },
      () => {
        setLocating(false);
        setError('Your location is not available. The route starts from Liwa City instead.');
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  }

  async function plan(withoutInterests = false) {
    if (!region) return;
    const und = understand(text);
    setAsked(und);
    setPhase('planning');
    setError('');
    setSelected(null);
    setSaved('idle');
    setRoad(null);
    try {
      const res = await api.post<{ data: RoutePreview }>('/routes/preview', {
        regionId: region.id,
        start: { latitude: start.lat, longitude: start.lng },
        startsAt: und.startsAt.toISOString(),
        availableMinutes: und.minutes,
        interests: withoutInterests ? [] : plannerInterests(und),
        travelMode: und.walking ? 'WALKING' : 'DRIVING',
        ...(und.budgetMinor !== undefined ? { budgetMinor: und.budgetMinor } : {}),
      });
      setPreview(res.data);
      setPhase('route');
      setExpanded(false);
    } catch (err) {
      setError(errorMessage(err));
      setPhase('ask');
    }
  }

  // Road line for the planned stops.
  useEffect(() => {
    if (phase !== 'route' || !stopLocations.length) return;
    roadAbort.current?.abort();
    const controller = new AbortController();
    roadAbort.current = controller;
    const stopPoints = stopLocations.map((l) => [l.branch.coordinates.longitude, l.branch.coordinates.latitude] as [number, number]);
    const startPoint: [number, number] = [start.lng, start.lat];
    roadBetween(start.mine ? stopPoints : [startPoint, ...stopPoints], controller.signal)
      .then((r) => {
        if (controller.signal.aborted) return;
        setRoad(start.mine ? { line: [startPoint, ...r.line], meters: r.meters } : r);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [phase, stopLocations, start]);

  async function save() {
    if (!preview) return;
    setSaved('saving');
    try {
      await api.post('/me/routes', { previewId: preview.id }, { idempotencyKey: newIdempotencyKey() });
      setSaved('saved');
    } catch (err) {
      setError(errorMessage(err));
      setSaved('idle');
    }
  }

  const stops = preview?.stops ?? [];
  const first = stops[0];
  const last = stops[stops.length - 1];
  const travelWord = asked?.walking ? 'walking' : 'driving';
  const missing = (asked?.interests ?? []).filter((i) => !i.supported);
  const routeLine = phase === 'route' && stops.length ? (road?.line ?? null) : null;

  // ---------- Overlays on the map ----------

  const overlay =
    phase === 'route' ? (
      <div className={p.mapTop}>
        <button type="button" className={u.iconButton} onClick={() => setPhase('ask')} aria-label="Change my plan">
          <IconChevronLeft size={22} />
        </button>
        {first && <span className={`${u.chip} ${u.chipFrost} ${p.mapTitle}`}>{partOfDay(first.arrivalAt)}</span>}
        <button type="button" className={u.iconButton} onClick={() => setTilted((t) => !t)} aria-pressed={tilted} aria-label={tilted ? 'Switch to a flat map' : 'Switch to the 3D map'}>
          {tilted ? <span className={p.toggleText}>2D</span> : <IconCube size={20} />}
        </button>
      </div>
    ) : (
      <div className={p.mapHero}>
        <div className={p.heroText}>
          <h1 className={p.heroTitle}>Plan my day</h1>
          <span className={`${u.arabic} ${p.heroArabic}`} lang="ar">
            خطط يومك
          </span>
          <span className={`${u.chip} ${u.chipFrost} ${p.heroChip}`}>
            <span className={u.openDot} />
            {loading ? 'Checking what is open' : `${openCount} ${openCount === 1 ? 'place' : 'places'} open now`}
          </span>
        </div>
        <Link href="/" className={u.iconButton} aria-label="Close and go back to the map">
          <IconClose size={20} />
        </Link>
      </div>
    );

  // ---------- Sheet content ----------

  const ask = (
    <div className={p.ask}>
      <div className={p.desktopTitle}>
        <h1 className={u.display}>Plan my day</h1>
        <span className={`${u.arabic} ${u.muted}`} lang="ar" style={{ fontSize: '1.1rem' }}>
          خطط يومك
        </span>
      </div>
      <div className={p.composer}>
        <label htmlFor="plan-text" className={u.srOnly}>
          Who is coming, for how long, and what do you love?
        </label>
        <textarea
          id="plan-text"
          className={p.textarea}
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => !desktop && setExpanded(true)}
          placeholder="Who is coming, for how long, and what do you love?"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void plan();
          }}
        />
        <div className={p.composerFoot}>
          <span className={`${u.caption} ${u.muted}`}>Type{speech ? ' or speak' : ''}, in English or Arabic</span>
          {speech && (
            <button type="button" className={`${p.mic} ${listening ? p.micOn : ''}`} onClick={listen} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Speak your plan'}>
              <IconMic size={20} />
            </button>
          )}
        </div>
      </div>

      {!text.trim() && (
        <div className={p.examples}>
          <span className={`${u.caption} ${u.muted}`}>Try one</span>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className={p.example} onClick={() => setText(ex)}>
              {ex}
            </button>
          ))}
        </div>
      )}

      <UnderstoodChips u={understood} text={text} />

      <div className={p.startRow}>
        <span className={`${u.caption} ${u.muted}`}>Start from</span>
        <div className={u.chips}>
          <button type="button" className={u.chip} aria-pressed={!start.mine} onClick={() => setStart(LIWA_CITY)}>
            <IconPin size={16} />
            Liwa City
          </button>
          <button type="button" className={u.chip} aria-pressed={start.mine} onClick={toggleMyLocation} disabled={locating}>
            <IconNavigate size={16} />
            {locating ? 'Finding you…' : 'My location'}
          </button>
        </div>
      </div>

      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );

  const askFooter = (
    <div className={p.footerStack}>
      <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={() => void plan()} disabled={!region || phase === 'planning'}>
        {phase === 'planning' ? (
          <>
            <span className={p.spinner} aria-hidden="true" />
            Planning your route…
          </>
        ) : (
          <>
            <IconRoute size={20} />
            Plan my route
          </>
        )}
      </button>
      <span className={`${u.caption} ${u.muted}`} style={{ textAlign: 'center' }}>
        We only use places that are open while you are there.
      </span>
    </div>
  );

  const routeView =
    preview && stops.length > 0 ? (
      <div className={p.route}>
        <div className={p.summary}>
          <h2 className={u.title}>
            {stops.length} {stops.length === 1 ? 'stop' : 'stops'}, {clock(first.arrivalAt)} to {clock(last.departureAt)}
          </h2>
          <p className={p.summaryLine}>
            {asked?.walking ? <IconWalk size={18} /> : <IconCar size={18} />}
            <span>
              {preview.estimatedTravelSeconds !== undefined ? `${duration(preview.estimatedTravelSeconds)} of ${travelWord}` : `Mostly ${travelWord}`}
              {road?.meters ? `, ${(road.meters / 1000).toFixed(road.meters < 10000 ? 1 : 0)} km` : ''}
              {preview.estimatedSpendMinor > 0 ? `, about ${money(preview.estimatedSpendMinor)} to spend` : ''}
            </span>
          </p>
        </div>

        <ol className={p.stops} aria-label="Stops in order">
          {stops.map((st, i) => (
            <StopCard
              key={st.branchId}
              stop={st}
              loc={stopLocations[i]}
              index={i}
              active={selected === st.businessId}
              asked={asked}
              onSelect={() => setSelected((cur) => (cur === st.businessId ? null : st.businessId))}
            />
          ))}
        </ol>

        {selected && (
          <button type="button" className={u.textButton} onClick={() => setSelected(null)} style={{ justifySelf: 'start' }}>
            Show the whole route
          </button>
        )}

        {missing.length > 0 && (
          <p className={u.notice}>
            <IconInfo size={18} />
            <span>Not on Liwa yet: {missing.map((m) => m.label.toLowerCase()).join(' and ')}. We left that out of this route.</span>
          </p>
        )}

        <details className={p.how}>
          <summary>How we planned this</summary>
          <ul>
            <li>Every stop is a verified Liwa business that is open for your whole visit.</li>
            {preview.warnings.map((w) => (
              <li key={w}>{friendlyWarning(w)}</li>
            ))}
          </ul>
        </details>

        {error && (
          <p className={u.error} role="alert">
            {error}
          </p>
        )}
      </div>
    ) : preview ? (
      <div className={p.route}>
        <h2 className={u.title}>No open place fits that yet</h2>
        <p className={u.muted}>
          Nothing on Liwa matches {asked?.interests.filter((i) => i.supported).map((i) => i.label.toLowerCase()).join(' and ') || 'your plan'} and stays open for your visit. Try another time, or
          see every open place instead.
        </p>
        <div className={u.row}>
          <button type="button" className={u.btn} onClick={() => void plan(true)}>
            Plan without interests
          </button>
          <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => setPhase('ask')}>
            Change my plan
          </button>
        </div>
      </div>
    ) : null;

  const routeFooter =
    preview && stops.length > 0 ? (
      <div className={p.routeActions}>
        <a className={`${u.btn} ${u.btnBlock}`} href={mapsUrl(start, stopLocations)} target="_blank" rel="noreferrer">
          <IconNavigate size={18} />
          Start route
        </a>
        {me ? (
          <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => void save()} disabled={saved !== 'idle'}>
            {saved === 'saved' ? 'Saved' : saved === 'saving' ? 'Saving…' : 'Save'}
          </button>
        ) : (
          <Link className={`${u.btn} ${u.btnSecondary}`} href={`/sign-in?next=${encodeURIComponent(`/plan?q=${encodeURIComponent(text)}`)}`}>
            Sign in to save
          </Link>
        )}
      </div>
    ) : undefined;

  return (
    <div className={p.screen}>
      <LiwaMap
        className={p.map}
        places={places}
        selectedId={selected}
        onSelect={(id) => id !== 'start' && setSelected(id)}
        route={routeLine}
        padding={padding}
        tilted={tilted}
        drift={phase !== 'route'}
        label="3D map of Liwa with your planned route"
      />
      {overlay}
      <MapSheet
        label={phase === 'route' ? 'Your route' : 'Plan my day'}
        expanded={expanded}
        onExpandedChange={setExpanded}
        footer={phase === 'route' ? routeFooter : askFooter}
      >
        {phase === 'route' ? routeView : ask}
      </MapSheet>
    </div>
  );
}
