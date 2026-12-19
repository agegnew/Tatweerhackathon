'use client';

import { useFormat, useLocale, useT } from '@liwa/i18n';
import { IconCalendar, IconTrophy } from '@/core/ui/icons';
import { KindArt } from './art';
import { harvestCopy } from './copy';
import { ordinal } from './data';
import { localized, type Award, type SeasonOffer } from './types';
import s from './harvest.module.css';

/** "25 May – 20 Jun". */
export function useWindowLabel() {
  const f = useFormat();
  return (from: string, to: string) => `${f.date(from, 'short')} – ${f.date(to, 'short')}`;
}

/** "Khalas · 1st place · 2026" / "خلاص · المركز ١ · 2026". */
export function useAwardLabel() {
  const t = useT(harvestCopy);
  const { locale } = useLocale();
  return (a: Award) => t('badge', { category: localized(a.category, locale), place: t('place', { n: ordinal(a.place, locale) }), year: String(a.seasonYear) });
}

export function AwardBadge({ award, tone = 'light' }: { award: Award; tone?: 'light' | 'dark' }) {
  const label = useAwardLabel();
  return (
    <span className={`${s.badge} ${tone === 'dark' ? s.badgeDark : ''}`}>
      <IconTrophy size={14} />
      {label(award)}
    </span>
  );
}

/**
 * One way to book ahead: cover art, what it is, the window, the deposit now. The whole card opens the booking sheet;
 * a sold-out or closed offer stays visible so the farm's season still reads.
 */
export function OfferCard({ offer, onBook, showShop = false }: { offer: SeasonOffer; onBook: (o: SeasonOffer) => void; showShop?: boolean }) {
  const t = useT(harvestCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const windowLabel = useWindowLabel();
  const title = localized(offer.title, locale);
  const unit = localized(offer.unit, locale);
  const shop = localized(offer.business.name, locale);
  const full = offer.left === 0;
  return (
    <button type="button" className={s.offer} onClick={() => onBook(offer)} disabled={!offer.bookable} aria-label={`${title}, ${shop}`}>
      <span className={s.offerArtWrap}>
        <KindArt kind={offer.kind} className={s.offerArt} />
        <span className={s.offerKind}>{t(`kind.${offer.kind}`)}</span>
        {offer.status === 'READY' && <span className={s.offerReady}>{t('card.readyNow')}</span>}
        {offer.award && (
          <span className={s.offerAward}>
            <AwardBadge award={offer.award} tone="dark" />
          </span>
        )}
      </span>
      <span className={s.offerBody}>
        {showShop && <span className={s.offerShop}>{shop}</span>}
        <span className={s.offerTitle}>{title}</span>
        <span className={s.offerUnit}>
          {unit} · {f.money(offer.priceMinor)}
        </span>
        <span className={s.offerWindow}>
          <IconCalendar size={15} />
          <span>
            {t(`when.${offer.kind}`)} {windowLabel(offer.windowStart, offer.windowEnd)}
          </span>
        </span>
        <span className={s.offerFoot}>
          <span className={s.offerNow}>
            {t('card.now', { amount: f.money(offer.depositMinor) })}
            {!full && offer.left <= 12 && <span className={s.offerLeft}>{t('card.left', { count: offer.left })}</span>}
          </span>
          <span className={`${s.offerBook} ${!offer.bookable ? s.offerBookOff : ''}`}>{full ? t('card.full') : offer.bookable ? t('card.book') : t('card.closed')}</span>
        </span>
      </span>
    </button>
  );
}
