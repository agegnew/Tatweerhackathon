'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError, errorMessage, newIdempotencyKey, type Page } from '@/core/api';
import { dayOfMonth, shortDate, text, type LocalizedText } from '@/core/format';
import { businessArabic, businessPhoto, photoUrl } from '@/core/photos';
import { useSession } from '@/core/session';
import { IconChevronRight, IconPassport } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { businessName, useLocations, type Location } from '@/features/discovery';
import p from './passport.module.css';
import { StampCard } from './stamp-card';

interface Stamp {
  id: string;
  businessId: string;
  kind: string;
  channel: string;
  status: string;
  awardedAt: string;
  assurance: string;
}

interface ChallengeProgress {
  challengeId: string;
  count: number;
  target: number;
  completed: boolean;
}

interface Passport {
  id: string;
  stamps: Stamp[];
  activeStampCount: number;
  challengeProgress: ChallengeProgress[];
}

interface Challenge {
  id: string;
  title?: LocalizedText;
  name?: LocalizedText;
}

const KIND: Record<string, string> = { IN_STORE: 'Purchase in person', ONLINE: 'Ordered online' };
const PEEK = 64;
const CARD = 220;
const SEEN_KEY = 'liwa.passport.seen.v1';

function readSeen(): number | null {
  try {
    const v = window.localStorage.getItem(SEEN_KEY);
    return v === null ? null : Number(v);
  } catch {
    return null;
  }
}

function writeSeen(n: number) {
  try {
    window.localStorage.setItem(SEEN_KEY, String(n));
  } catch {
    // Private mode: the drop-in plays again next time, nothing else changes.
  }
}

function Header({ count }: { count?: number }) {
  return (
    <header className={p.header}>
      <div className={u.spread} style={{ alignItems: 'baseline' }}>
        <h1 className={u.display}>Passport</h1>
        <span className={`${u.arabic} ${p.headerArabic}`} lang="ar">
          جواز ليوا
        </span>
      </div>
      {count !== undefined && <p className={u.muted}>{count === 1 ? '1 stamp collected in Liwa' : `${count} stamps collected in Liwa`}</p>}
    </header>
  );
}

function ChallengeCard({ progress, title }: { progress: ChallengeProgress; title: string }) {
  const share = Math.min(1, progress.count / progress.target);
  const left = Math.max(0, progress.target - progress.count);
  return (
    <div className={`${u.card} ${p.challenge}`}>
      <span className={p.challengeIcon}>
        <IconPassport size={22} />
      </span>
      <span className={p.challengeText}>
        <span className={u.h3}>{title}</span>
        <span className={p.bar} role="progressbar" aria-valuemin={0} aria-valuemax={progress.target} aria-valuenow={progress.count} aria-label={title}>
          <span style={{ transform: `scaleX(${share})` }} />
        </span>
        <span className={`${u.caption} ${u.muted}`}>
          {progress.completed ? 'Complete. Your reward is ready.' : `${progress.count} of ${progress.target}, ${left} to go`}
        </span>
      </span>
      <IconChevronRight size={20} />
    </div>
  );
}

function StampStack({ stamps, names }: { stamps: Stamp[]; names: Map<string, Location> }) {
  const [open, setOpen] = useState<number | null>(null);
  const [fresh, setFresh] = useState<number>(0);

  // The newest stamp drops into place once, the first time the visitor sees it.
  useEffect(() => {
    const seen = readSeen();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage after mount
    if (seen !== null && stamps.length > seen) setFresh(stamps.length - seen);
    writeSeen(stamps.length);
  }, [stamps.length]);

  const extra = open !== null && open < stamps.length - 1 ? CARD - PEEK + 12 : 0;
  const height = (stamps.length - 1) * PEEK + CARD + extra;

  return (
    <div className={p.stack} style={{ height }}>
      {stamps.map((st, i) => {
        const loc = names.get(st.businessId);
        const top = i * PEEK + (open !== null && i > open ? CARD - PEEK + 12 : 0);
        const isNew = i >= stamps.length - fresh;
        return (
          <StampCard
            key={st.id}
            className={p.stacked}
            style={{ transform: `translateY(${top}px)`, zIndex: i + 1 }}
            name={loc ? businessName(loc.business) : 'Liwa business'}
            arabic={loc ? businessArabic(loc.business) : undefined}
            photo={businessPhoto(loc?.business)}
            dateLabel={shortDate(st.awardedAt)}
            day={dayOfMonth(st.awardedAt)}
            kind={KIND[st.channel] ?? 'Purchase'}
            isNew={isNew}
            expanded={open === i}
            onClick={() => setOpen((cur) => (cur === i || i === stamps.length - 1 ? null : i))}
          />
        );
      })}
    </div>
  );
}

function StillToCollect({ stamps, locations }: { stamps: Stamp[]; locations: Location[] }) {
  const collected = new Set(stamps.map((st) => st.businessId));
  const all = [...new Map(locations.map((l) => [l.business.id, l])).values()];
  const left = all.filter((l) => !collected.has(l.business.id));
  if (!all.length || !left.length) return null;
  const done = all.length - left.length;
  return (
    <Link href="/plan" className={`${u.card} ${p.challenge} ${p.collect}`}>
      <span className={p.makers} aria-hidden="true">
        {left.slice(0, 3).map((l) => (
          // eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own
          <img key={l.business.id} src={photoUrl(businessPhoto(l.business), 'sm')} alt="" />
        ))}
      </span>
      <span className={p.challengeText}>
        <span className={u.h3}>
          {left.length === 1 ? '1 family business' : `${left.length} family businesses`} still to collect
        </span>
        <span className={p.bar} role="progressbar" aria-valuemin={0} aria-valuemax={all.length} aria-valuenow={done} aria-label="Businesses collected">
          <span style={{ transform: `scaleX(${done / all.length})` }} />
        </span>
        <span className={`${u.caption} ${u.muted}`}>
          {done} of {all.length} collected. Plan a day through the rest.
        </span>
      </span>
      <IconChevronRight size={20} />
    </Link>
  );
}

export function PassportPage() {
  const { me, checking } = useSession();
  const { region, locations } = useLocations();
  const programId = region?.passportProgramId ?? null;
  const passport = useApi<{ data: Passport }>(me && programId ? `/me/passport?programId=${programId}` : null);
  const challenges = useApi<Page<Challenge>>(region ? `/challenges?regionId=${region.id}` : null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');

  const names = useMemo(() => new Map((locations ?? []).map((l) => [l.business.id, l])), [locations]);
  const challengeTitles = useMemo(() => new Map((challenges.data?.data ?? []).map((ch) => [ch.id, text(ch.title ?? ch.name) || 'Passport challenge'])), [challenges.data]);
  const notOpened = passport.error instanceof ApiError && passport.error.code === 'PASSPORT_NOT_INITIALIZED';

  if (!checking && !me) {
    return (
      <div className={u.narrow}>
        <Header />
        <div className={p.preview} aria-hidden="true">
          {(['dates', 'coffee', 'weaving'] as const).map((photo, i) => (
            <StampCard key={photo} className={p.stacked} style={{ transform: `translateY(${i * PEEK}px)`, zIndex: i + 1 }} name={['Palm Pantry', 'Oasis Roastery', 'Heritage Workshop'][i]} photo={photo} dateLabel="Example" day={String(12 + i)} kind="Purchase in person" />
          ))}
        </div>
        <div className={u.stack}>
          <h2 className={u.h2}>Collect a stamp at every family business</h2>
          <p className={u.muted}>Buy at a stall or order ahead, and each purchase the merchant confirms adds a photo stamp to your passport.</p>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/sign-in?next=/passport">
            Sign in to see your passport
          </Link>
        </div>
      </div>
    );
  }

  async function openPassport() {
    if (!programId) return;
    setOpening(true);
    setError('');
    try {
      await api.post('/me/passports', { programId }, { idempotencyKey: newIdempotencyKey() });
      passport.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setOpening(false);
    }
  }

  const stamps = [...(passport.data?.data.stamps ?? [])].filter((st) => st.status === 'ACTIVE').sort((a, b) => a.awardedAt.localeCompare(b.awardedAt));
  const progress = passport.data?.data.challengeProgress ?? [];

  return (
    <div className={u.narrow}>
      <Header count={passport.data ? stamps.length : undefined} />

      {error && (
        <p className={u.error} role="alert">
          {error}
        </p>
      )}
      {passport.error && !notOpened && (
        <p className={u.error} role="alert">
          {errorMessage(passport.error)}
        </p>
      )}

      {notOpened ? (
        <section className={`${u.card} ${u.cardPad}`}>
          <h2 className={u.h2}>Open your passport</h2>
          <p className={u.muted}>Your passport collects a stamp for every purchase from a Liwa family business. It is private to you, and opening it does not sign you up for any messages.</p>
          <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={opening} onClick={() => void openPassport()}>
            {opening ? 'Opening…' : 'Open my passport'}
          </button>
        </section>
      ) : passport.loading || checking || !programId ? (
        <div className={u.skeleton} style={{ height: 420, borderRadius: 24 }} />
      ) : passport.data ? (
        <>
          {progress.map((pr) => (
            <ChallengeCard key={pr.challengeId} progress={pr} title={challengeTitles.get(pr.challengeId) ?? 'Passport challenge'} />
          ))}

          <div className={u.spread}>
            <h2 className={u.h2}>Your stamps</h2>
            {stamps.length > 1 && <span className={`${u.caption} ${u.muted}`}>Tap a card to open it</span>}
          </div>

          {stamps.length > 0 ? (
            <StampStack stamps={stamps} names={names} />
          ) : (
            <div className={p.emptySlot}>
              <span className={p.emptySeal}>
                <span className={p.sealWord}>LIWA</span>
              </span>
              <h3 className={u.h3}>Your first stamp goes here</h3>
              <p className={`${u.small} ${u.muted}`}>Buy from a family business, at the stall or online, and the merchant&apos;s stamp lands in this spot.</p>
              <Link className={`${u.btn} ${u.btnSmall}`} href="/">
                Find a business on the map
              </Link>
            </div>
          )}

          <StillToCollect stamps={stamps} locations={locations ?? []} />

          {stamps.length > 0 && (
            <p className={`${u.small} ${u.muted}`}>
              Stamps are added when the merchant confirms a purchase: straight away at the stall, and for online orders when you collect them.{' '}
              <Link className={u.link} href="/plan">
                Plan a day to collect more
              </Link>
            </p>
          )}
        </>
      ) : null}
    </div>
  );
}
