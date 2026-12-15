'use client';

// A place the guide recommended (server data only). The whole card opens the store page; the photo and the Arabic
// hours come from the map's own data when it has loaded.
import Link from 'next/link';
import { useFormat, useT } from '@liwa/i18n';
import { businessPhoto, photoUrl } from '@/core/photos';
import u from '@/core/ui/ui.module.css';
import type { Location } from '@/features/discovery';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { RatingBadge } from '@/features/discovery/kit';
import { guideCopy } from './copy';
import { categoryText, dirFor, displayText, distanceText, hoursText, placeNames } from './format';
import s from './guide.module.css';
import type { GuideLocale, GuidePlaceCard } from './types';

interface Props {
  card: GuidePlaceCard;
  location: Location | undefined;
  /** Language of the answer the card belongs to (its `why` is written in it). */
  answerLocale: GuideLocale;
  onOpen: () => void;
}

export function PlaceCard({ card, location, answerLocale, onOpen }: Props) {
  const t = useT(guideCopy);
  const f = useFormat();
  const names = placeNames(card.name, f.locale);
  const hours = hoursText(card, t, f);
  const distance = distanceText(card.distanceMeters, t, f);
  const photo = photoUrl(businessPhoto(location?.business ?? { name: card.name }), 'sm');
  const why = card.why ? displayText(card.why) : '';

  return (
    <li className={s.placeItem}>
      <Link href={`/businesses/${card.businessId}`} className={s.place} onClick={onOpen}>
        {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
        <img className={s.placePhoto} src={photo} alt="" loading="lazy" />
        {location && <RatingBadge business={location.business} className={s.placeRating} />}
        <span className={s.placeText}>
          <span className={s.placeName} lang={names.primaryLang} dir={dirFor(names.primaryLang)}>
            {names.primary || t('businessFallback')}
          </span>
          {names.secondary && (
            <span className={s.placeSecond} lang={names.secondaryLang} dir={dirFor(names.secondaryLang)}>
              {names.secondary}
            </span>
          )}
          <span className={s.placeMeta}>
            {categoryText(card.category, t)} · <bdi>{t(card.distanceFrom === 'VISITOR' ? 'away' : 'fromCentre', { distance })}</bdi>
          </span>
          <span className={`${s.placeHours} ${card.openNow ? s.placeHoursOpen : ''}`}>
            <span className={card.openNow ? u.openDot : u.closedDot} aria-hidden="true" />
            <span lang={hours.lang}>{hours.text}</span>
          </span>
          {typeof card.priceFromMinor === 'number' && (
            <span className={`${s.placeMeta} ${u.tabular}`}>
              <bdi>{t('priceFrom', { price: f.money(card.priceFromMinor) })}</bdi>
            </span>
          )}
          {why && (
            <span className={s.placeWhy} lang={answerLocale} dir={dirFor(answerLocale)}>
              {why}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
