'use client';

// /visit (FE-024, cust-loyalty §2.4): the landing after scanning a staff screen's rotating visit code
// (`<origin>/visit#<token>`). The token lives in the fragment (never sent to a server or kept in history): it is moved
// to sessionStorage at once so it survives the sign-in round trip, for 5 minutes at most.
//
// Behind NEXT_PUBLIC_FEATURE_STAFF_CHECKIN (default off, _critic §2.6): staff cannot list pending check-ins yet, so
// the business app does not show these codes. With the flag off this page explains the visitor's own code instead.
// With it on: POST /visits/checkins → the visitor shows LIWA-CHECKIN:1:<checkinId> → staff confirm → a VISIT stamp.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { encodeCounterCode } from '@liwa/utils';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { dayOfMonth } from '@/core/format';
import { useSession } from '@/core/session';
import { IconCheckCircle } from '@/core/ui/icons';
import { QrCode } from '@/core/ui/qr-code';
import u from '@/core/ui/ui.module.css';
import { useNow } from '@/core/use-countdown';
import { usePoll } from '@/core/use-poll';
import { passportCopy } from './copy';
import {
  isMissingRoute,
  isNotOpened,
  passportPath,
  sessionRead,
  sessionWrite,
  stampKindKey,
  useWakeLock,
  type Checkin,
  type Passport,
  type Stamp,
} from './data';
import { ActionBar, BackLink, ErrorNote, SignInPrompt, Skeletons, useMapShops, useShopNames, type MapShops } from './kit';
import k from './loyalty.module.css';
import { secondaryArabic } from './passport-extras';
import { StampCard } from './stamp-card';
import { STAFF_CHECKIN } from './visit-code-page';
import { visitsCopy } from './visits-copy';

const PENDING_KEY = 'liwa.visit.pending';
const CHECKIN_KEY = 'liwa.visit.checkin';
const TOKEN_TTL_MS = 5 * 60_000;
/** CHECKIN_CONFIRM_WINDOW_SECONDS on the backend. */
const CONFIRM_WINDOW_MS = 30 * 60_000;
const SLOW_AFTER_MS = 3 * 60_000;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,256}$/;

interface PendingToken {
  token: string;
  savedAt: number;
  /** Reused on a retry or refresh, so the server replays instead of failing. */
  key: string;
}

interface SavedCheckin {
  checkin: Checkin;
  baseline: string[];
  at: number;
}

/** Takes the token out of the URL at once; falls back to one saved in this tab under 5 minutes ago. */
function takeToken(): { pending: PendingToken | null; saved: SavedCheckin | null } {
  const hash = window.location.hash.slice(1);
  if (hash) {
    window.history.replaceState(null, '', '/visit');
    let token = '';
    try {
      token = decodeURIComponent(hash).trim();
    } catch {
      token = '';
    }
    const pending = { token, savedAt: Date.now(), key: newIdempotencyKey() };
    sessionWrite(PENDING_KEY, pending);
    sessionWrite(CHECKIN_KEY, null);
    return { pending, saved: null };
  }
  const saved = sessionRead<SavedCheckin>(CHECKIN_KEY);
  if (saved && Date.now() - saved.at < CONFIRM_WINDOW_MS) return { pending: null, saved };
  sessionWrite(CHECKIN_KEY, null);
  const pending = sessionRead<PendingToken>(PENDING_KEY);
  if (pending && Date.now() - pending.savedAt < TOKEN_TTL_MS) return { pending, saved: null };
  sessionWrite(PENDING_KEY, null);
  return { pending: null, saved: null };
}

export function VisitScanPage() {
  const t = useT(visitsCopy);
  const { me, checking } = useSession();
  // undefined until the browser was read (the fragment is only readable there).
  const [start, setStart] = useState<{ pending: PendingToken | null; saved: SavedCheckin | null } | undefined>(undefined);

  useEffect(() => {
    let found: { pending: PendingToken | null; saved: SavedCheckin | null } = { pending: null, saved: null };
    if (STAFF_CHECKIN) found = takeToken();
    else {
      // The flow is off: drop any code from the URL and storage, and explain the visitor's own code instead.
      if (window.location.hash) window.history.replaceState(null, '', '/visit');
      sessionWrite(PENDING_KEY, null);
      sessionWrite(CHECKIN_KEY, null);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fragment is only readable in the browser
    setStart(found);
  }, []);

  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/passport" label={t('back')} />
      {start === undefined || checking ? (
        <Skeletons heights={[40, 220]} label={t('scan.checking')} />
      ) : !STAFF_CHECKIN || (!start.pending && !start.saved) ? (
        <OwnCode noToken={STAFF_CHECKIN} />
      ) : !me ? (
        <SignInPrompt title={t('scan.signInTitle')} body={t('scan.signInBody')} next="/visit" />
      ) : (
        <CheckIn pending={start.pending} saved={start.saved} />
      )}
    </div>
  );
}

/** The permitted alternative: the visitor's own code at /passport/code. */
function OwnCode({ noToken }: { noToken: boolean }) {
  const t = useT(visitsCopy);
  return (
    <>
      <div className={u.stack} style={{ gap: '0.5rem' }}>
        <h1 className={u.title}>{t('scan.title')}</h1>
        <p className={u.muted}>{noToken ? t('scan.noToken') : t('scan.ownCode')}</p>
      </div>
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href="/passport/code?purpose=VISIT">
          {noToken ? t('scan.useCode') : t('scan.showCode')}
        </Link>
      </ActionBar>
      <p className={`${u.small} ${u.muted}`}>{t('rules.VISIT')}</p>
    </>
  );
}

type Outcome = { kind: 'error'; code: string; error: unknown } | { kind: 'rejected' } | { kind: 'timeout' };

function CheckIn({ pending, saved }: { pending: PendingToken | null; saved: SavedCheckin | null }) {
  const t = useT(visitsCopy);
  const base = useMapShops();
  const programId = base.region?.passportProgramId ?? null;
  const [checkin, setCheckin] = useState<SavedCheckin | null>(saved);
  const [stamp, setStamp] = useState<Stamp | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusRoute, setStatusRoute] = useState(true);
  const started = useRef(false);
  const now = useNow();

  const branch = checkin ? base.locations?.find((l) => l.branch.id === checkin.checkin.branchId) : undefined;
  const businessId = branch?.business.id ?? checkin?.checkin.businessId;
  const shops = useShopNames(base, businessId ? [businessId] : []);
  const shop = businessId ? shops.name(businessId) : '';

  async function request(p: PendingToken) {
    if (!programId) return;
    setBusy(true);
    setOutcome(null);
    try {
      if (!TOKEN_RE.test(p.token)) throw new ApiError(404, 'NOT_FOUND', 'Visit code not recognised');
      let baseline: string[] = [];
      try {
        const before = await api.get<{ data: Passport }>(passportPath(programId, 10));
        baseline = before.data.stamps.map((s) => s.id);
      } catch (err) {
        if (!isNotOpened(err)) throw err;
      }
      const res = await api.post<{ data: Checkin }>('/visits/checkins', { challengeToken: p.token }, { idempotencyKey: p.key });
      const next = { checkin: res.data, baseline, at: Date.now() };
      sessionWrite(PENDING_KEY, null);
      sessionWrite(CHECKIN_KEY, next);
      setCheckin(next);
    } catch (err) {
      const code = err instanceof ApiError ? (err.code === 'VALIDATION_ERROR' ? 'NOT_FOUND' : err.code) : 'NETWORK';
      // A terminal answer: the code is spent or wrong. A network failure keeps it for "Try again" (same key replays).
      if (err instanceof ApiError && err.status !== 0 && err.status < 500) sessionWrite(PENDING_KEY, null);
      setOutcome({ kind: 'error', code, error: err });
    } finally {
      setBusy(false);
    }
  }

  // Automatic: one check-in request as soon as the region (programme) is known.
  useEffect(() => {
    if (started.current || !pending || checkin || !programId) return;
    started.current = true;
    void request(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per token
  }, [pending, programId, checkin]);

  const confirmedStampId = checkin?.checkin.status === 'CONFIRMED' ? checkin.checkin.stampId : undefined;
  const waiting = Boolean(checkin) && !stamp && outcome === null;
  const age = checkin && now !== null ? now - checkin.at : 0;
  useWakeLock(waiting);

  const isTheStamp = (s: Stamp, c: SavedCheckin) =>
    s.status === 'ACTIVE' &&
    (s.id === confirmedStampId || (!c.baseline.includes(s.id) && s.kind === 'VISIT' && (!businessId || s.businessId === businessId)));

  // Wait for the staff: a new VISIT stamp at this business, and (when the API has it) the check-in's own status.
  usePoll<{ stamp?: Stamp; status?: string }>(
    async (signal) => {
      const c = checkin;
      if (!c || !programId) return {};
      const [pass, status] = await Promise.all([
        api.get<{ data: Passport }>(passportPath(programId, 10), { signal }).catch((err: unknown) => {
          if (isNotOpened(err)) return null;
          throw err;
        }),
        statusRoute
          ? api.get<{ data: Checkin }>(`/me/visit-checkins/${c.checkin.id}`, { signal }).catch((err: unknown) => {
              if (isMissingRoute(err)) setStatusRoute(false);
              return null;
            })
          : Promise.resolve(null),
      ]);
      return { stamp: pass?.data.stamps.find((s) => isTheStamp(s, c)), status: status?.data.status };
    },
    {
      intervalMs: 2500,
      enabled: waiting && age < CONFIRM_WINDOW_MS && Boolean(programId),
      key: checkin?.checkin.id,
      maxMs: Math.max(0, CONFIRM_WINDOW_MS - age),
      until: (d) => Boolean(d.stamp) || d.status === 'REJECTED',
      onData: (d) => {
        if (d.stamp) {
          setStamp(d.stamp);
          sessionWrite(CHECKIN_KEY, null);
        } else if (d.status === 'REJECTED') {
          setOutcome({ kind: 'rejected' });
          sessionWrite(CHECKIN_KEY, null);
        }
      },
    },
  );

  const timedOut = waiting && checkin !== null && age >= CONFIRM_WINDOW_MS;

  if (base.error && !base.region) return <ErrorNote error={base.error} />;

  if (stamp) return <Added stamp={stamp} base={base} />;

  if (outcome?.kind === 'error') {
    const known = ['NOT_FOUND', 'QR_EXPIRED', 'VISIT_ALREADY_RECORDED', 'INELIGIBLE', 'RATE_LIMITED'] as const;
    const code = (known as readonly string[]).includes(outcome.code) ? (outcome.code as (typeof known)[number]) : null;
    const canRetry = !code && pending !== null;
    return (
      <>
        <h1 className={u.title}>{t('scan.title')}</h1>
        <ErrorNote error={outcome.error} message={code ? t(`scan.errors.${code}`) : undefined} onRetry={canRetry && !busy ? () => void request(pending) : undefined} />
        <ActionBar>
          {code === 'VISIT_ALREADY_RECORDED' ? (
            <Link className={`${u.btn} ${u.btnBlock}`} href="/passport">
              {t('seePassport')}
            </Link>
          ) : (
            <Link className={`${u.btn} ${u.btnBlock}`} href="/passport/code?purpose=VISIT">
              {t('scan.useCode')}
            </Link>
          )}
        </ActionBar>
      </>
    );
  }

  if (outcome?.kind === 'rejected' || timedOut) {
    return (
      <>
        <h1 className={u.title}>{shop ? t('scan.titleAt', { shop }) : t('scan.title')}</h1>
        <p className={u.notice} role="status">
          {outcome?.kind === 'rejected' ? t('scan.rejected') : t('scan.timedOut')}
        </p>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/passport/code?purpose=VISIT">
            {t('scan.useCode')}
          </Link>
        </ActionBar>
      </>
    );
  }

  if (!checkin) return <Skeletons heights={[40, 240]} label={t('scan.checking')} />;

  return (
    <>
      <div className={u.stack} style={{ gap: '0.5rem' }}>
        <h1 className={u.title}>{shop ? t('scan.titleAt', { shop }) : t('scan.title')}</h1>
        <p className={u.muted}>{t('scan.pending')}</p>
      </div>
      <section className={k.qrCard}>
        <div className={`${k.qrBox} ${k.qrBoxSmall}`}>
          <QrCode value={encodeCounterCode({ kind: 'CHECKIN', checkinId: checkin.checkin.id })} size={220} label={t('scan.qrLabel')} />
        </div>
        <p className={k.waiting} aria-live="polite">
          <span className={k.pulse} aria-hidden="true" />
          {t('scan.waiting')}
        </p>
        {age >= SLOW_AFTER_MS && (
          <p className={`${u.small} ${u.muted}`} role="status">
            {t('scan.slow')}
          </p>
        )}
      </section>
      <div className={k.secondaryActions}>
        <Link className={u.textButton} href="/passport/code?purpose=VISIT">
          {t('scan.useCode')}
        </Link>
      </div>
    </>
  );
}

function Added({ stamp, base }: { stamp: Stamp; base: MapShops }) {
  const t = useT(visitsCopy);
  const tp = useT(passportCopy);
  const f = useFormat();
  const shops = useShopNames(base, [stamp.businessId]);
  const name = shops.name(stamp.businessId);
  return (
    <div className={k.success}>
      <p className={`${u.h2} ${k.successHead}`} role="status">
        <IconCheckCircle size={26} />
        <span>{name ? t('added.VISIT', { shop: name }) : t('scan.added')}</span>
      </p>
      <StampCard
        name={name || tp('stamps.unknownShop')}
        arabic={secondaryArabic(shops, stamp.businessId, name)}
        photo={shops.photo(stamp.businessId)}
        dateLabel={f.date(stamp.awardedAt, 'short')}
        day={dayOfMonth(stamp.awardedAt)}
        kind={tp(`kind.${stampKindKey(stamp)}`)}
        isNew
      />
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href="/passport">
          {t('seePassport')}
        </Link>
      </ActionBar>
    </div>
  );
}
