'use client';

// /harvest — "Liwa's year": the festival crowd comes in December, the harvest in summer. The ribbon walks the year
// (festival, tanbeet, Ramadan and Eid, Bishara, the Dates Festival, weddings, the October auction), the chips filter
// what can be booked now across every farm and maker, and the champions are the official festival results.
import Link from 'next/link';
import { useState } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { ICON_FLIP_RTL, IconChevronRight, IconExternal, IconTrophy } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useNow } from '@/core/use-countdown';
import { BackLink, ErrorNote, Skeletons } from '@/features/discovery';
import { KindArt } from './art';
import { BookSheet } from './book-sheet';
import { BookingRow } from './bookings';
import { harvestCopy } from './copy';
import { activeBooking, ordinal, useAwards, useMyBookings, useOpenOffers } from './data';
import { OfferCard } from './offer-card';
import { localized, type SeasonKind, type SeasonOffer } from './types';
import s from './harvest.module.css';

const KINDS: SeasonKind[] = ['BISHARA', 'TANBEET', 'CHAMPION', 'MADE_TO_ORDER'];

const YEAR: Array<{ key: 'dec' | 'feb' | 'mar' | 'jun' | 'jul' | 'aug' | 'oct'; month: number; kind: SeasonKind | null }> = [
  { key: 'dec', month: 12, kind: null },
  { key: 'feb', month: 2, kind: 'TANBEET' },
  { key: 'mar', month: 3, kind: 'CHAMPION' },
  { key: 'jun', month: 6, kind: 'BISHARA' },
  { key: 'jul', month: 7, kind: 'CHAMPION' },
  { key: 'aug', month: 8, kind: 'MADE_TO_ORDER' },
  { key: 'oct', month: 10, kind: 'CHAMPION' },
];

function monthName(month: number, locale: 'en' | 'ar'): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-AE' : 'en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2027, month - 1, 15)));
}

/** The moment of the year we are in (the latest one that has started), wrapping around December. */
function currentMoment(now: Date): string {
  const m = Number(new Intl.DateTimeFormat('en-GB', { month: 'numeric', timeZone: 'Asia/Dubai' }).format(now));
  const started = YEAR.filter((y) => y.month <= m && y.key !== 'dec');
  return m === 12 || m === 1 || started.length === 0 ? 'dec' : started[started.length - 1].key;
}

export function HarvestPage() {
  const t = useT(harvestCopy);
  const { locale } = useLocale();
  const [kind, setKind] = useState<SeasonKind | null>(null);
  const [open, setOpen] = useState<SeasonOffer | null>(null);
  const offers = useOpenOffers();
  const awards = useAwards();
  const mine = (useMyBookings().data?.data ?? []).filter(activeBooking);
  const nowMs = useNow();
  const now = nowMs === null ? null : currentMoment(new Date(nowMs));
  const all = offers.data?.data ?? [];
  const shown = kind ? all.filter((o) => o.kind === kind) : all;
  const counts = new Map(KINDS.map((k) => [k, all.filter((o) => o.kind === k && o.bookable).length]));
  const champions = awards.data?.data ?? [];

  return (
    <div className={s.hub}>
      <BackLink href="/" label={t('hub.back')} className={s.hubBack} />
      <header className={s.hubHero}>
        <div className={s.hubArts} aria-hidden="true">
          {KINDS.map((k) => (
            <span key={k} className={s.hubArt}>
              <KindArt kind={k} className={s.hubArtSvg} />
            </span>
          ))}
        </div>
        <div className={s.hubHeroText}>
          <h1 className={u.display}>{t('hub.title')}</h1>
          {locale === 'en' && (
            <span className={`${u.arabic} ${s.hubArabic}`} lang="ar">
              {t('hub.titleAr')}
            </span>
          )}
          <p className={s.hubLine}>{t('hub.line')}</p>
        </div>
      </header>

      <ol className={s.ribbon} aria-label={t('hub.title')}>
        {YEAR.map((y) => {
          const isNow = y.key === now;
          const active = y.kind !== null && kind === y.kind;
          return (
            <li key={y.key}>
              <button
                type="button"
                className={`${s.moment} ${isNow ? s.momentNow : ''} ${active ? s.momentOn : ''}`}
                aria-pressed={y.kind ? active : undefined}
                onClick={() => setKind(y.kind === null || active ? null : y.kind)}
              >
                <span className={s.momentMonth}>{monthName(y.month, locale)}</span>
                <span className={s.momentName}>{t(`year.${y.key}`)}</span>
                {isNow && <span className={s.momentTag}>{t('hub.now')}</span>}
              </button>
            </li>
          );
        })}
      </ol>

      {mine.length > 0 && (
        <section aria-labelledby="yours-title" className={s.hubSection}>
          <div className={u.spread}>
            <h2 id="yours-title" className={u.h2}>
              {t('hub.yours')}
            </h2>
            <Link href="/orders" className={`${u.caption} ${s.more}`}>
              {t('hub.seeAll')}
              <IconChevronRight size={14} className={ICON_FLIP_RTL} />
            </Link>
          </div>
          <ul className={s.bookingList}>
            {mine.slice(0, 3).map((b) => (
              <li key={b.id}>
                <BookingRow booking={b} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="book-now-title" className={s.hubSection}>
        <h2 id="book-now-title" className={u.h2}>
          {t('hub.bookNow')}
        </h2>
        <div className={s.kindChips} role="group" aria-label={t('hub.bookNow')}>
          <button type="button" className={u.chip} aria-pressed={kind === null} onClick={() => setKind(null)}>
            {t('hub.all')}
          </button>
          {KINDS.map((k) => (
            <button key={k} type="button" className={u.chip} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>
              {t(`kind.${k}`)}
              {counts.get(k) ? <span className={s.chipCount}>{counts.get(k)}</span> : null}
            </button>
          ))}
        </div>
        {offers.error && <ErrorNote error={offers.error} onRetry={offers.reload} />}
        {offers.loading && !offers.data && <Skeletons heights={[300, 300]} radius={24} />}
        {offers.data && shown.length === 0 && <p className={u.notice}>{t('hub.nothing')}</p>}
        <ul className={s.offerGrid}>
          {shown.map((o) => (
            <li key={o.id}>
              <OfferCard offer={o} onBook={setOpen} showShop />
            </li>
          ))}
        </ul>
      </section>

      {champions.length > 0 && (
        <section aria-labelledby="champions-title" className={s.hubSection}>
          <div className={s.blockHead}>
            <h2 id="champions-title" className={u.h2}>
              {t('hub.champions')}
            </h2>
            <span className={`${u.caption} ${u.muted}`}>{t('hub.championsLine')}</span>
          </div>
          <ul className={s.champions}>
            {champions.map((a) => (
              <li key={a.id} className={s.champion}>
                <span className={`${s.medal} ${a.place === 1 ? s.gold : a.place === 2 ? s.silver : a.place === 3 ? s.bronze : ''}`} aria-hidden="true">
                  {a.place <= 3 ? <IconTrophy size={18} /> : a.place}
                </span>
                <Link href={`/businesses/${a.businessId}`} className={s.championText}>
                  <strong>{localized(a.business.name, locale)}</strong>
                  <span className={`${u.caption} ${u.muted}`}>
                    {localized(a.category, locale)} · {t('place', { n: ordinal(a.place, locale) })} · {localized(a.competition, locale)} {a.seasonYear}
                  </span>
                </Link>
                {a.sourceUrl && (
                  <a href={a.sourceUrl} target="_blank" rel="noreferrer" className={s.source} aria-label={`${t('hub.results')}: ${localized(a.competition, locale)}`}>
                    {t('hub.results')}
                    <IconExternal size={13} />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <BookSheet offer={open} onClose={() => setOpen(null)} />
    </div>
  );
}
