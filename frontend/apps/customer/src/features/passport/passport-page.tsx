'use client';

// /passport (FE-019, cust-loyalty §2.1). Nati's stamp stack and cards, plus: kind filter, visit-stamp entry, rewards
// strip, challenge cards that open the challenge (or the reward the server issued), stamps on the way, the reversed
// history, and paging for older stamps. The backend awards and counts; this page shows its answer and refetches it
// when the tab becomes visible again (there is no realtime socket).
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey, type Page } from '@/core/api';
import { dayOfMonth } from '@/core/format';
import { useOnline } from '@/core/online';
import { businessPhoto, photoUrl, type PhotoKey } from '@/core/photos';
import { useSession } from '@/core/session';
import { ICON_FLIP_RTL, IconChevronRight } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import type { Location } from '@/features/discovery';
import { passportCopy } from './copy';
import {
  activeStamps,
  groupByShop,
  isNotOpened,
  stampFilterKind,
  stampKindKey,
  useChallenges,
  useOnVisible,
  usePassport,
  useRewards,
  type OrderSummary,
  type Stamp,
  type StampGroup,
} from './data';
import { ActionBar, ErrorNote, PageTitle, Skeletons, useMapShops, useShopNames, type Shops } from './kit';
import k from './loyalty.module.css';
import {
  ChallengeCard,
  CollectVisitCard,
  KindFilter,
  ReversedHistory,
  RewardsStrip,
  secondaryArabic,
  SeeAllChallenges,
  StampsOnTheWay,
  StoryCard,
  type KindFilterValue,
} from './passport-extras';
import p from './passport.module.css';
import { StampCard } from './stamp-card';

const PEEK = 64;
const CARD = 220;
/** Newest `awardedAt` the visitor has seen; a newer ACTIVE stamp drops in once. */
const SEEN_KEY = 'liwa.passport.seen.v2';

function readSeen(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function writeSeen(iso: string) {
  try {
    window.localStorage.setItem(SEEN_KEY, iso);
  } catch {
    // Private mode: the drop-in plays again next time, nothing else changes.
  }
}

function Header({ count }: { count?: number }) {
  const t = useT(passportCopy);
  return (
    <PageTitle
      title={t('title')}
      other={t('titleOther')}
      sub={count !== undefined ? <p className={u.muted}>{t('stampsCollected', { count })}</p> : undefined}
    />
  );
}

function StampStack({
  groups,
  shops,
  fresh,
  openId,
  onToggle,
}: {
  groups: StampGroup[];
  shops: Shops;
  fresh: ReadonlySet<string>;
  openId: string | null;
  onToggle: (id: string, isLast: boolean) => void;
}) {
  const t = useT(passportCopy);
  const f = useFormat();
  const open = openId === null ? -1 : groups.findIndex((g) => g.stamp.id === openId);
  const extra = open >= 0 && open < groups.length - 1 ? CARD - PEEK + 12 : 0;
  const height = (groups.length - 1) * PEEK + CARD + extra;

  return (
    <div className={p.stack} style={{ height }}>
      {groups.map(({ stamp: st, ids, count }, i) => {
        const top = i * PEEK + (open >= 0 && i > open ? CARD - PEEK + 12 : 0);
        const name = shops.name(st.businessId) || t('stamps.unknownShop');
        return (
          <StampCard
            key={st.id}
            className={p.stacked}
            style={{ transform: `translateY(${top}px)`, zIndex: i + 1 }}
            name={name}
            arabic={secondaryArabic(shops, st.businessId, name)}
            photo={shops.photo(st.businessId)}
            dateLabel={f.date(st.awardedAt, 'short')}
            day={dayOfMonth(st.awardedAt)}
            kind={t(`kind.${stampKindKey(st)}`)}
            count={count}
            isNew={ids.some((id) => fresh.has(id))}
            expanded={open === i}
            onClick={() => onToggle(st.id, i === groups.length - 1)}
          />
        );
      })}
    </div>
  );
}

function StillToCollect({ stamps, locations }: { stamps: Stamp[]; locations: Location[] }) {
  const t = useT(passportCopy);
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
        <span className={u.h3}>{t('stillToCollect.title', { count: left.length })}</span>
        <span className={p.bar} role="progressbar" aria-valuemin={0} aria-valuemax={all.length} aria-valuenow={done} aria-label={t('stillToCollect.label')}>
          <span style={{ transform: `scaleX(${done / all.length})` }} />
        </span>
        <span className={`${u.caption} ${u.muted}`}>{t('stillToCollect.progress', { done, total: all.length })}</span>
      </span>
      <IconChevronRight size={20} className={ICON_FLIP_RTL} />
    </Link>
  );
}

function SignedOutPreview() {
  const t = useT(passportCopy);
  const examples: { photo: PhotoKey; name: string }[] = [
    { photo: 'dates', name: t('preview.shop1') },
    { photo: 'coffee', name: t('preview.shop2') },
    { photo: 'weaving', name: t('preview.shop3') },
  ];
  return (
    <div className={u.narrow}>
      <Header />
      <div className={p.preview} aria-hidden="true">
        {examples.map((ex, i) => (
          <StampCard
            key={ex.photo}
            className={p.stacked}
            style={{ transform: `translateY(${i * PEEK}px)`, zIndex: i + 1 }}
            name={ex.name}
            photo={ex.photo}
            dateLabel={t('preview.example')}
            day={String(12 + i)}
            kind={t('kind.IN_STORE')}
          />
        ))}
      </div>
      <div className={u.stack}>
        <h2 className={u.h2}>{t('preview.heading')}</h2>
        <p className={u.muted}>{t('preview.body')}</p>
      </div>
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href="/sign-in?next=/passport">
          {t('preview.signIn')}
        </Link>
      </ActionBar>
    </div>
  );
}

export function PassportPage() {
  const { me, checking } = useSession();
  const t = useT(passportCopy);
  if (checking) {
    return (
      <div className={u.narrow}>
        <Header />
        <Skeletons heights={[84, 420]} label={t('loading')} radius={24} />
      </div>
    );
  }
  if (!me) return <SignedOutPreview />;
  return <SignedInPassport />;
}

function SignedInPassport() {
  const t = useT(passportCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const online = useOnline();
  const base = useMapShops();
  const programId = base.region?.passportProgramId ?? null;
  const pass = usePassport(programId, true);
  const rewards = useRewards(true);
  const orders = useApi<Page<OrderSummary>>('/me/orders?limit=20');
  const progress = useMemo(() => pass.passport?.challengeProgress ?? [], [pass.passport]);
  const progressIds = useMemo(() => progress.map((c) => c.challengeId), [progress]);
  const challenges = useChallenges(base.region?.id, progressIds);

  const ids = useMemo(
    () => [...new Set([...pass.stamps.map((s) => s.businessId), ...(orders.data?.data ?? []).map((o) => o.businessId)])],
    [pass.stamps, orders.data],
  );
  const shops = useShopNames(base, ids);

  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<{ error?: unknown; message?: string } | null>(null);
  const [kind, setKind] = useState<KindFilterValue>('ALL');
  const [openId, setOpenId] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());

  // The cheap substitute for the missing realtime socket: refetch when the visitor comes back to the tab.
  useOnVisible(() => {
    pass.reload();
    rewards.reload();
    orders.reload();
  });

  const active = useMemo(() => activeStamps(pass.stamps), [pass.stamps]);

  // A stamp newer than the last one the visitor saw drops into place once ("New stamp"); badges stay until they leave.
  useEffect(() => {
    const newest = active[0]?.awardedAt;
    if (!newest) return;
    const seen = readSeen();
    if (seen && newest <= seen) return;
    writeSeen(newest);
    if (!seen) return; // first look: nothing is "new"
    const added = active.filter((s) => s.awardedAt > seen).map((s) => s.id);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage once the server answered
    setFresh((prev) => new Set([...prev, ...added]));
  }, [active]);

  async function openPassport() {
    if (!programId) return;
    setOpening(true);
    setOpenError(null);
    try {
      await api.post('/me/passports', { programId }, { idempotencyKey: newIdempotencyKey() });
      pass.reload();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INELIGIBLE') setOpenError({ message: t('open.ineligible') });
      else setOpenError({ error: err });
    } finally {
      setOpening(false);
    }
  }

  const notOpened = isNotOpened(pass.error);
  const regionReady = base.region !== undefined;
  const noProgram = regionReady && !programId;
  const data = pass.passport;

  // One card per shop (repeat stamps show as ×N), the shop stamped longest ago at the top of the stack and the latest
  // in front (Nati's wallet stack), filtered by kind.
  const shown = groupByShop(active.filter((s) => kind === 'ALL' || stampFilterKind(s) === kind)).reverse();
  const openStamp = shown.find((g) => g.stamp.id === openId)?.stamp ?? (openId === null ? shown[shown.length - 1]?.stamp : undefined);

  return (
    <div className={u.narrow}>
      <Header count={data && !notOpened ? data.activeStampCount : undefined} />

      {!online && pass.loadedAt !== undefined && (
        <p className={`${u.notice} ${k.offline}`} role="status">
          {t('offline', { time: f.time(pass.loadedAt) })}
        </p>
      )}

      {base.error !== undefined && !regionReady ? (
        <ErrorNote error={base.error} />
      ) : noProgram ? (
        <p className={u.notice} role="status">
          {t('noProgram')}
        </p>
      ) : notOpened ? (
        <section className={`${u.card} ${u.cardPad}`}>
          <h2 className={u.h2}>{t('open.heading')}</h2>
          <p className={u.muted}>{t('open.body')}</p>
          {openError && <ErrorNote error={openError.error} message={openError.message} />}
          <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={opening || !online} aria-busy={opening || undefined} onClick={() => void openPassport()}>
            {opening ? t('open.opening') : t('open.action')}
          </button>
        </section>
      ) : !data ? (
        pass.error ? (
          <ErrorNote error={pass.error} onRetry={pass.reload} />
        ) : (
          <Skeletons heights={[84, 420]} label={t('loading')} radius={24} />
        )
      ) : (
        <>
          {pass.error !== undefined && <ErrorNote error={pass.error} onRetry={pass.reload} />}

          <CollectVisitCard />
          <StoryCard stamps={pass.stamps} locations={base.locations ?? []} />
          <RewardsStrip grants={rewards.items} />

          {progress.map((pr) => (
            <ChallengeCard key={pr.challengeId} progress={pr} title={challenges.byId.get(pr.challengeId)?.title} grants={rewards.items} />
          ))}
          <SeeAllChallenges />

          <div className={u.spread}>
            <h2 className={u.h2}>{t('stamps.heading')}</h2>
            {shown.length > 1 && <span className={`${u.caption} ${u.muted}`}>{t('stamps.tapHint')}</span>}
          </div>

          <KindFilter
            stamps={active}
            value={kind}
            onChange={(v) => {
              setKind(v);
              setOpenId(null);
            }}
          />

          {shown.length > 0 ? (
            <>
              <StampStack
                groups={shown}
                shops={shops}
                fresh={fresh}
                openId={openId}
                onToggle={(id, isLast) => setOpenId((cur) => (cur === id || isLast ? null : id))}
              />
              {openStamp && (
                <Link className={`${u.link} ${k.detailsLink}`} href={`/passport/stamps/${openStamp.id}`}>
                  {t('stamps.detailsFor', { shop: shops.name(openStamp.businessId) || t('stamps.unknownShop') })}
                  <IconChevronRight size={18} className={ICON_FLIP_RTL} />
                </Link>
              )}
            </>
          ) : (
            <div className={p.emptySlot}>
              <span className={p.emptySeal}>
                <span className={p.sealWord}>LIWA</span>
              </span>
              <h3 className={u.h3}>{t('stamps.emptyTitle')}</h3>
              <p className={`${u.small} ${u.muted}`}>{t('stamps.emptyBody')}</p>
              <Link className={`${u.btn} ${u.btnSmall}`} href="/" style={{ minHeight: 44 }}>
                {t('stamps.emptyAction')}
              </Link>
            </div>
          )}

          {pass.hasMore && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} disabled={pass.loadingMore} aria-busy={pass.loadingMore || undefined} onClick={pass.loadMore}>
              {pass.loadingMore ? t('stamps.loadingOlder') : t('stamps.older')}
            </button>
          )}

          <StampsOnTheWay orders={orders.data?.data} shops={shops} />

          <StillToCollect stamps={active} locations={base.locations ?? []} />

          <ReversedHistory stamps={pass.stamps} shops={shops} />

          <p className={`${u.small} ${u.muted}`} lang={locale}>
            {t('footer')}{' '}
            <Link className={u.link} href="/plan">
              {t('footerLink')}
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
