'use client';

// /passport/code (FE-024, cust-loyalty §2.3): the visitor shows a single-use code; the staff scan it at the business
// Counter, which records the visit or activity. No camera and no location on the visitor's phone. The page waits by
// polling the passport (2.5 s, paused while hidden) for a new stamp of the chosen kind. Codes are never renewed
// automatically (the backend allows 30 an hour).
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { proofCode } from '@liwa/utils';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { dayOfMonth } from '@/core/format';
import { useOnline } from '@/core/online';
import { useSession } from '@/core/session';
import { IconCheckCircle, IconInfo } from '@/core/ui/icons';
import { QrCode } from '@/core/ui/qr-code';
import u from '@/core/ui/ui.module.css';
import { useCountdown } from '@/core/use-countdown';
import { usePoll } from '@/core/use-poll';
import { passportCopy } from './copy';
import { isNotOpened, passportPath, stampFilterKind, stampKindKey, useChallenges, useWakeLock, type Passport, type Stamp, type VisitProof } from './data';
import { ActionBar, BackLink, ErrorNote, SignInPrompt, Skeletons, useMapShops, useShopNames, type MapShops } from './kit';
import k from './loyalty.module.css';
import { secondaryArabic } from './passport-extras';
import { eligibleKinds } from './rules';
import { StampCard } from './stamp-card';
import { visitsCopy } from './visits-copy';

type Purpose = 'VISIT' | 'EXPERIENCE';

/** The staff-screen code flow (/visit) is behind this flag until staff can list pending check-ins (_critic §2.6). */
export const STAFF_CHECKIN = process.env.NEXT_PUBLIC_FEATURE_STAFF_CHECKIN === 'true' || process.env.NEXT_PUBLIC_FEATURE_STAFF_CHECKIN === '1';

const POLL_MS = 2500;
const HINT_AFTER_S = 120;

export function VisitCodePage() {
  const t = useT(visitsCopy);
  const { me, checking } = useSession();
  const purpose: Purpose = useSearchParams().get('purpose') === 'EXPERIENCE' ? 'EXPERIENCE' : 'VISIT';
  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/passport" label={t('back')} />
      {checking ? (
        <Skeletons heights={[44, 56, 120]} label={t('making')} />
      ) : me ? (
        <VisitCode initial={purpose} />
      ) : (
        <SignInPrompt title={t('signInTitle')} body={t('signInBody')} next={purpose === 'EXPERIENCE' ? '/passport/code?purpose=EXPERIENCE' : '/passport/code'} />
      )}
    </div>
  );
}

interface Live {
  proof: VisitProof;
  /** Stamp ids in the passport just before the code was shown. */
  baseline: ReadonlySet<string>;
}

function VisitCode({ initial }: { initial: Purpose }) {
  const t = useT(visitsCopy);
  const tp = useT(passportCopy);
  const online = useOnline();
  const base = useMapShops();
  const programId = base.region?.passportProgramId ?? null;
  const [purpose, setPurpose] = useState<Purpose>(initial);
  const [live, setLive] = useState<Live | null>(null);
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState<{ error?: unknown; message?: string } | null>(null);
  const [stamp, setStamp] = useState<Stamp | null>(null);
  const tapKey = useRef<string | null>(null);

  const found = (data: { data: Passport }, l: Live): Stamp | undefined =>
    data.data.stamps.find((s) => !l.baseline.has(s.id) && s.status === 'ACTIVE' && stampFilterKind(s) === l.proof.purpose);

  // At zero, one last look: the staff may have scanned in the final seconds.
  const lastLook = () => {
    const l = live;
    if (!l || !programId) return;
    api.get<{ data: Passport }>(passportPath(programId, 10)).then(
      (data) => {
        const s = found(data, l);
        if (s) setStamp(s);
      },
      () => undefined,
    );
  };
  const countdown = useCountdown(live?.proof.expiresAt, { onEnd: lastLook });
  const showing = live !== null && stamp === null;
  const expired = showing && countdown.expired;
  useWakeLock(showing && !expired);

  // Wait for the staff's scan: a new ACTIVE stamp of this kind. The countdown ends the wait (one last look first).
  usePoll<{ data: Passport }>((signal) => api.get<{ data: Passport }>(passportPath(programId ?? '', 10), { signal }), {
    intervalMs: POLL_MS,
    enabled: showing && Boolean(programId) && countdown.secondsLeft !== 0,
    key: live?.proof.expiresAt,
    until: (data) => (live ? Boolean(found(data, live)) : false),
    onData: (data) => {
      const s = live ? found(data, live) : undefined;
      if (s) setStamp(s);
    },
  });

  async function showCode() {
    if (making || !programId || !online) return;
    setMaking(true);
    setFailure(null);
    setStamp(null);
    tapKey.current ??= newIdempotencyKey(); // one tap, one code: a network retry replays it
    try {
      // What is already in the passport, so only a stamp that arrives after this counts as "the staff scanned".
      let baseline = new Set<string>();
      try {
        const before = await api.get<{ data: Passport }>(passportPath(programId, 10));
        baseline = new Set(before.data.stamps.map((s) => s.id));
      } catch (err) {
        if (!isNotOpened(err)) throw err; // a first stamp opens the passport by itself
      }
      const res = await api.post<{ data: VisitProof }>('/me/visit-proofs', { purpose }, { idempotencyKey: tapKey.current });
      tapKey.current = null;
      setLive({ proof: res.data, baseline });
    } catch (err) {
      if (err instanceof ApiError && err.status !== 0 && err.status < 500) tapKey.current = null;
      if (err instanceof ApiError && err.status === 429) {
        const minutes = Math.max(1, Math.ceil((err.retryAfterSeconds ?? 60) / 60));
        setFailure({ message: t('rateLimited', { count: minutes }) });
      } else setFailure({ error: err });
    } finally {
      setMaking(false);
    }
  }

  function choose(next: Purpose) {
    if (next === purpose || making) return;
    setPurpose(next);
    setLive(null);
    setStamp(null);
    setFailure(null);
  }

  if (base.region && !programId) return <p className={u.notice}>{tp('noProgram')}</p>;

  if (stamp) return <Success stamp={stamp} purpose={live?.proof.purpose ?? purpose} base={base} />;

  const secondsLeft = countdown.secondsLeft ?? 300;
  const minutesLeft = Math.ceil(secondsLeft / 60);

  return (
    <>
      <div className={u.stack} style={{ gap: '0.5rem' }}>
        <h1 className={u.title}>{t('title')}</h1>
        <p className={u.muted}>{t('intro')}</p>
      </div>

      <div className={k.segmented} role="group" aria-label={t('purposeLabel')}>
        {(['VISIT', 'EXPERIENCE'] as const).map((p) => (
          <button key={p} type="button" className={k.segment} aria-pressed={purpose === p} disabled={making} onClick={() => choose(p)}>
            {t(`purpose.${p}`)}
          </button>
        ))}
      </div>

      {failure && <ErrorNote error={failure.error} message={failure.message} />}

      {showing && !expired && (
        <section className={k.qrCard} aria-labelledby="visit-code-title">
          <h2 id="visit-code-title" className={u.srOnly}>
            {t(`purpose.${live.proof.purpose}`)}
          </h2>
          <div className={k.qrBox}>
            <QrCode value={proofCode(live.proof.purpose, live.proof.token)} size={260} label={t(`qrLabel.${live.proof.purpose}`)} />
          </div>
          <p className={k.countdown}>{t('worksFor', { time: countdown.label || '5:00' })}</p>
          <p className={u.srOnly} aria-live="polite">
            {t('minutesLeft', { count: minutesLeft })}
          </p>
          <p className={k.waiting} aria-live="polite">
            <span className={k.pulse} aria-hidden="true" />
            {t('waiting')}
          </p>
          {secondsLeft <= 300 - HINT_AFTER_S && (
            <p className={`${u.small} ${u.muted}`} role="status">
              {t(`stillWaiting.${live.proof.purpose}`)}
            </p>
          )}
        </section>
      )}

      {expired && (
        <section className={k.qrCard}>
          <div className={k.expiredBox}>
            <div className={u.stack} style={{ gap: '0.35rem' }}>
              <p className={u.h3} style={{ color: 'var(--ink)' }}>
                {t('expired')}
              </p>
              <p className={u.small}>{t('expiredBody')}</p>
            </div>
          </div>
        </section>
      )}

      {(!showing || expired) && (
        <ActionBar>
          <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={making || !online || !programId} aria-busy={making || undefined} onClick={() => void showCode()}>
            {making ? t('making') : expired ? t('newCode') : t('show')}
          </button>
        </ActionBar>
      )}

      <div className={u.stack} style={{ gap: '0.5rem' }}>
        <p className={`${u.small} ${u.muted}`} style={{ display: 'flex', gap: '0.5rem' }}>
          <IconInfo size={18} style={{ flex: 'none', marginTop: 2 }} />
          <span>{t(`rules.${purpose}`)}</span>
        </p>
        {STAFF_CHECKIN && purpose === 'VISIT' && <p className={`${u.small} ${u.muted}`}>{t('scanHint')}</p>}
      </div>
    </>
  );
}

function Success({ stamp, purpose, base }: { stamp: Stamp; purpose: Purpose; base: MapShops }) {
  const t = useT(visitsCopy);
  const tp = useT(passportCopy);
  const f = useFormat();
  const shops = useShopNames(base, [stamp.businessId]);
  const challenges = useChallenges(base.region?.id, []);
  const name = shops.name(stamp.businessId);
  // Flow 4.2 step 3: say it plainly when every live challenge is purchase-only.
  const purchaseOnly = useMemo(() => {
    const live = challenges.live ?? [];
    return live.length > 0 && live.every((c) => eligibleKinds(c.rules).every((kind) => kind === 'PURCHASE'));
  }, [challenges.live]);

  return (
    <div className={k.success}>
      <p className={`${u.h2} ${k.successHead}`} role="status">
        <IconCheckCircle size={26} />
        <span>{name ? t(`added.${purpose}`, { shop: name }) : t(`addedShort.${purpose}`)}</span>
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
      {purpose === 'VISIT' && purchaseOnly && <p className={`${u.small} ${u.muted}`}>{t('visitNoPurchase')}</p>}
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href="/passport">
          {t('seePassport')}
        </Link>
      </ActionBar>
      <div className={k.secondaryActions}>
        <Link className={u.textButton} href="/challenges">
          {t('challenges')}
        </Link>
      </div>
    </div>
  );
}
