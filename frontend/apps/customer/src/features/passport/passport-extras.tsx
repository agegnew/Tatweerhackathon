'use client';

// Additive sections of /passport (cust-loyalty §2.1): the visit-stamp entry, the rewards strip, challenge cards that
// link somewhere, kind filter chips, stamps on the way, and the reversed-stamp history. Server data only.
import Link from 'next/link';
import { useMemo } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { dayOfMonth, type LocalizedText } from '@/core/format';
import { photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronRight, IconGift, IconPassport, IconPlay, IconQr, IconTrophy } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import type { Location } from '@/features/discovery';
import { passportCopy } from './copy';
import {
  grantForChallenge,
  isPendingStamp,
  isUsableGrant,
  orderKindKey,
  rewardHref,
  stampFilterKind,
  stampKindKey,
  type ChallengeProgress,
  type OrderSummary,
  type RewardGrant,
  type Stamp,
  type StampKind,
} from './data';
import { Pill, Row, type Shops } from './kit';
import k from './loyalty.module.css';
import p from './passport.module.css';
import { StampCard } from './stamp-card';
import { buildStory, canPlay } from './story/build-story';
import { storyCopy } from './story/copy';

/** FE-024 entry: the visitor's own code, no camera or location. */
export function CollectVisitCard() {
  const t = useT(passportCopy);
  return (
    <Link href="/passport/code" className={`${u.card} ${p.challenge} ${p.collect}`}>
      <span className={`${p.challengeIcon}`}>
        <IconQr size={22} />
      </span>
      <span className={p.challengeText}>
        <span className={u.h3}>{t('collect.title')}</span>
        <span className={`${u.caption} ${u.muted}`}>{t('collect.body')}</span>
      </span>
      <IconChevronRight size={20} className={ICON_FLIP_RTL} />
    </Link>
  );
}

/** My Liwa story: the trip as a short film, from the second shop on. */
export function StoryCard({ stamps, locations }: { stamps: readonly Stamp[]; locations: readonly Location[] }) {
  const t = useT(storyCopy);
  const story = useMemo(
    () => buildStory(stamps, new Map(locations.map(({ business, branch }) => [business.id, { lng: branch.coordinates.longitude, lat: branch.coordinates.latitude }]))),
    [stamps, locations],
  );
  if (!canPlay(story)) return null;
  return (
    <Link href="/story" className={`${u.card} ${p.challenge} ${p.collect}`}>
      <span className={p.storyThumb} style={{ backgroundImage: `url(${photoUrl('dunes', 'sm')})` }}>
        <IconPlay size={22} fill="currentColor" />
      </span>
      <span className={p.challengeText}>
        <span className={u.h3}>{t('card')}</span>
        <span className={`${u.caption} ${u.muted}`}>{t('cardBody', { count: story.days })}</span>
      </span>
      <IconChevronRight size={20} className={ICON_FLIP_RTL} />
    </Link>
  );
}

/** Shown only when the server lists a reward that can be used now (AVAILABLE or RESERVED). */
export function RewardsStrip({ grants }: { grants: readonly RewardGrant[] | undefined }) {
  const t = useT(passportCopy);
  const ready = (grants ?? []).filter(isUsableGrant);
  if (!ready.length) return null;
  return (
    <Link href={ready.length === 1 ? `/rewards/${ready[0].id}` : '/rewards'} className={`${u.card} ${p.challenge} ${p.collect}`}>
      <span className={`${p.challengeIcon} ${k.iconTileInk}`}>
        <IconGift size={22} />
      </span>
      <span className={p.challengeText}>
        <span className={u.h3}>{t('rewardsReady', { count: ready.length })}</span>
        <span className={`${u.caption} ${u.muted}`}>{t('rewardsReadyBody')}</span>
      </span>
      <IconChevronRight size={20} className={ICON_FLIP_RTL} />
    </Link>
  );
}

/**
 * One challenge from the server's `challengeProgress`. "Your reward is ready" only when the server issued a grant for
 * this challenge (never promised from `completed` alone); then the card opens that reward.
 */
export function ChallengeCard({ progress, title, grants }: { progress: ChallengeProgress; title: LocalizedText | undefined; grants: readonly RewardGrant[] | undefined }) {
  const t = useT(passportCopy);
  const { locale } = useLocale();
  const name = pickText(title, locale).text || t('challenge.fallbackTitle');
  const grant = progress.completed ? grantForChallenge(grants, progress.challengeId) : undefined;
  const usable = grant && isUsableGrant(grant);
  const share = progress.target > 0 ? Math.min(1, progress.count / progress.target) : 0;
  const left = Math.max(0, progress.target - progress.count);
  const line = !progress.completed
    ? t('challenge.progress', { count: progress.count, target: progress.target, left })
    : usable
      ? t('challenge.ready')
      : grant?.status === 'REDEEMED'
        ? t('challenge.used')
        : t('challenge.complete');
  return (
    <Link href={(usable && rewardHref(grants, progress.challengeId)) || `/challenges/${progress.challengeId}`} className={`${u.card} ${p.challenge} ${p.collect}`}>
      <span className={`${p.challengeIcon} ${usable ? k.iconTileInk : ''}`}>{usable ? <IconGift size={22} /> : <IconPassport size={22} />}</span>
      <span className={p.challengeText}>
        <span className={u.h3} dir="auto">
          {name}
        </span>
        <span className={p.bar} role="progressbar" aria-valuemin={0} aria-valuemax={progress.target} aria-valuenow={progress.count} aria-label={name}>
          <span style={{ transform: `scaleX(${share})` }} />
        </span>
        <span className={`${u.caption} ${u.muted}`}>{line}</span>
      </span>
      <IconChevronRight size={20} className={ICON_FLIP_RTL} />
    </Link>
  );
}

export function SeeAllChallenges() {
  const t = useT(passportCopy);
  return (
    <Row
      href="/challenges"
      lead={
        <span className={k.iconTile}>
          <IconTrophy size={22} />
        </span>
      }
      title={t('challenge.seeAll')}
      sub={t('challenge.seeAllBody')}
    />
  );
}

export type KindFilterValue = 'ALL' | StampKind;
const KINDS: readonly StampKind[] = ['PURCHASE', 'VISIT', 'EXPERIENCE'];

/** Kind chips with counts of ACTIVE stamps. Hidden when only one kind exists; a chip with 0 is hidden. */
export function KindFilter({ stamps, value, onChange }: { stamps: readonly Stamp[]; value: KindFilterValue; onChange: (v: KindFilterValue) => void }) {
  const t = useT(passportCopy);
  const counts = new Map<StampKind, number>();
  for (const s of stamps) counts.set(stampFilterKind(s), (counts.get(stampFilterKind(s)) ?? 0) + 1);
  const present = KINDS.filter((kind) => (counts.get(kind) ?? 0) > 0);
  if (present.length < 2) return null;
  return (
    <div className={k.chipRow} role="group" aria-label={t('stamps.filterLabel')}>
      <button type="button" className={u.chip} aria-pressed={value === 'ALL'} onClick={() => onChange('ALL')}>
        {t('stamps.all', { count: stamps.length })}
      </button>
      {present.map((kind) => (
        <button key={kind} type="button" className={u.chip} aria-pressed={value === kind} onClick={() => onChange(kind)}>
          {t(`stamps.${kind}`, { count: counts.get(kind) ?? 0 })}
        </button>
      ))}
    </div>
  );
}

/** "Pending issuance" (FE-019): orders whose stamp is not earned yet, kept apart from earned stamps. */
export function StampsOnTheWay({ orders, shops }: { orders: readonly OrderSummary[] | undefined; shops: Shops }) {
  const t = useT(passportCopy);
  const f = useFormat();
  const pending = (orders ?? []).filter((o) => isPendingStamp(o.stampStatus));
  if (!pending.length) return null;
  return (
    <section className={k.section} aria-labelledby="passport-on-the-way">
      <div className={u.stack} style={{ gap: '0.2rem' }}>
        <h2 id="passport-on-the-way" className={u.h2}>
          {t('onTheWay.heading')}
        </h2>
        <p className={`${u.small} ${u.muted}`}>{t('onTheWay.body')}</p>
      </div>
      <div className={k.pendingGrid}>
        {pending.map((o) => {
          const shop = shops.name(o.businessId) || t('stamps.unknownShop');
          const status = isPendingStamp(o.stampStatus) ? t(`onTheWay.${o.stampStatus}`) : '';
          return (
            <Link key={o.id} href={`/orders/${o.id}`} className={k.pendingLink} aria-label={`${t('onTheWay.openOrder', { shop })}. ${status}`}>
              <StampCard
                compact
                pending
                name={shop}
                arabic={secondaryArabic(shops, o.businessId, shop)}
                photo={shops.photo(o.businessId)}
                dateLabel={f.date(o.createdAt, 'short')}
                day={dayOfMonth(o.createdAt)}
                kind={t(`kind.${orderKindKey(o.channel)}`)}
                status={status}
              />
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** REVERSED stamps stay visible as history, with the server's plain-language reason (FE-019). */
export function ReversedHistory({ stamps, shops }: { stamps: readonly Stamp[]; shops: Shops }) {
  const t = useT(passportCopy);
  const f = useFormat();
  const reversed = stamps.filter((s) => s.status === 'REVERSED');
  if (!reversed.length) return null;
  return (
    <details className={k.history}>
      <summary>
        <span>{t('history.title', { count: reversed.length })}</span>
        <IconChevronRight size={20} />
      </summary>
      <div className={k.historyBody}>
        <p className={`${u.small} ${u.muted}`}>{t('history.body')}</p>
        {reversed.map((s) => (
          <Row
            key={s.id}
            href={`/passport/stamps/${s.id}`}
            muted
            title={shops.name(s.businessId) || t('stamps.unknownShop')}
            sub={
              <>
                {t(`kind.${stampKindKey(s)}`)} · {f.date(s.awardedAt, 'medium')}
                {s.reversalReason && (
                  <>
                    <br />
                    <span lang="en" dir="auto">
                      {s.reversalReason}
                    </span>
                  </>
                )}
              </>
            }
            end={<Pill tone="danger">{t('history.reversed')}</Pill>}
          />
        ))}
      </div>
    </details>
  );
}

/** The Arabic name under the English one (English UI only; in Arabic the name is already Arabic). */
export function secondaryArabic(shops: Shops, businessId: string, shown: string): string | undefined {
  const ar = shops.arabic(businessId);
  return ar && ar !== shown ? ar : undefined;
}
