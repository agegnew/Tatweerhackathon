'use client';

// The storefront's After Liwa pieces (composed by cust-storefront):
//  - <ShopAwards>  verified competition badges under the shop's name in the hero
//  - <StoreSeason> "Book ahead": the shop's Bishara, Tanbeet, champion and made-to-order offers, each opening the sheet
// Both render nothing while loading, on error or when the shop has none, so a shop without them looks as before.
import Link from 'next/link';
import { useState } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconChevronRight, IconExternal } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { BookSheet } from './book-sheet';
import { harvestCopy } from './copy';
import { useOpenOffers, useShopAwards, useShopOffers } from './data';
import { AwardBadge, OfferCard } from './offer-card';
import type { SeasonOffer } from './types';
import s from './harvest.module.css';

export function ShopAwards({ businessId }: { businessId: string }) {
  const awards = useShopAwards(businessId).data?.data ?? [];
  if (awards.length === 0) return null;
  return (
    <span className={s.heroBadges}>
      {awards.slice(0, 2).map((a) =>
        a.sourceUrl ? (
          <a key={a.id} href={a.sourceUrl} target="_blank" rel="noreferrer" className={s.heroBadgeLink}>
            <AwardBadge award={a} tone="dark" />
            <IconExternal size={12} />
          </a>
        ) : (
          <AwardBadge key={a.id} award={a} tone="dark" />
        ),
      )}
    </span>
  );
}

export function StoreSeason({ businessId }: { businessId: string }) {
  const t = useT(harvestCopy);
  const offers = useShopOffers(businessId).data?.data ?? [];
  const [open, setOpen] = useState<SeasonOffer | null>(null);
  if (offers.length === 0) return null;
  return (
    <section aria-labelledby="book-ahead-title" className={s.storeSection}>
      <div className={u.spread}>
        <h2 id="book-ahead-title" className={u.h2}>
          {t('store.title')}
        </h2>
        <Link href="/harvest" className={`${u.caption} ${s.more}`}>
          {t('hub.title')}
          <IconChevronRight size={14} className={ICON_FLIP_RTL} />
        </Link>
      </div>
      <ul className={s.rail}>
        {offers.map((o) => (
          <li key={o.id} className={s.railItem}>
            <OfferCard offer={o} onBook={setOpen} />
          </li>
        ))}
      </ul>
      <BookSheet offer={open} onClose={() => setOpen(null)} />
    </section>
  );
}

/** The After Liwa entry on the Explore sheet, after the Liwa Box card. Only while something is open to book. */
export function YearCard() {
  const t = useT(harvestCopy);
  const { locale } = useLocale();
  const offers = useOpenOffers().data?.data ?? [];
  if (offers.filter((o) => o.bookable).length === 0) return null;
  return (
    <Link href="/harvest" className={s.yearCard}>
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative background photo */}
      <img src={photoUrl('dates')} alt="" className={s.yearPhoto} />
      <span className={s.yearText}>
        <span className={s.yearTitle}>{t('explore.title')}</span>
        {locale === 'en' && (
          <span className={`${u.arabic} ${s.yearArabic}`} lang="ar">
            {t('hub.titleAr')}
          </span>
        )}
        <span className={s.yearLine}>{t('explore.line')}</span>
      </span>
      <span className={s.yearGo} aria-hidden="true">
        <IconChevronRight size={20} className={ICON_FLIP_RTL} />
      </span>
    </Link>
  );
}
