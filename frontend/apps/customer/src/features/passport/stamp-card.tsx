'use client';

import type { CSSProperties } from 'react';
import { useT } from '@liwa/i18n';
import { photoUrl, type PhotoKey } from '@/core/photos';
import u from '@/core/ui/ui.module.css';
import { passportCopy } from './copy';
import p from './passport.module.css';

export interface StampCardProps {
  name: string;
  arabic?: string;
  photo: PhotoKey;
  /** Top-right label, such as "13 Dec" or "Today". */
  dateLabel: string;
  /** Day of the month for the LIWA seal. */
  day: string;
  kind: string;
  /** Stamps from this shop the card stands for (shown as ×N above 1). */
  count?: number;
  /** Shown instead of the date when the stamp is not (yet) counted, such as "Stamped when you collect". */
  status?: string;
  pending?: boolean;
  isNew?: boolean;
  /** A shorter card (pending stamps, history). */
  compact?: boolean;
  className?: string;
  style?: CSSProperties;
  onClick?: () => void;
  expanded?: boolean;
}

/** A passport stamp as a collectible photo card, Wallet style (approved Clean premium design). */
export function StampCard({ name, arabic, photo, dateLabel, day, kind, count = 1, status, pending, isNew, compact, className, style, onClick, expanded }: StampCardProps) {
  const t = useT(passportCopy);
  const body = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
      <img className={p.cardPhoto} src={photoUrl(photo)} alt="" loading="lazy" />
      <span className={p.cardTop}>
        <span className={p.cardNames}>
          <span className={p.cardName} dir="auto">
            {name}
          </span>
          {arabic && (
            <span className={`${u.arabic} ${p.cardArabic}`} lang="ar">
              {arabic}
            </span>
          )}
        </span>
        <span className={p.cardDate}>{status ?? dateLabel}</span>
      </span>
      <span className={p.cardBottom}>
        <span className={p.cardKinds}>
          <span className={p.cardKind}>{kind}</span>
          {count > 1 && (
            <span className={p.cardKind} dir="ltr" aria-label={t('stamps.times', { count })}>
              ×{count}
            </span>
          )}
        </span>
        <span className={p.seal} role="img" aria-label={t('stamps.seal', { day })}>
          <span className={p.sealWord} aria-hidden="true">
            LIWA
          </span>
          <span className={p.sealDay} aria-hidden="true">
            {day}
          </span>
        </span>
      </span>
      {isNew && <span className={p.newBadge}>{t('stamps.newStamp')}</span>}
    </>
  );
  const classes = `${p.card} ${compact ? p.cardCompact : ''} ${pending ? p.cardPending : ''} ${isNew ? p.cardNew : ''} ${className ?? ''}`;
  if (onClick) {
    return (
      <button type="button" className={classes} style={style} onClick={onClick} aria-expanded={expanded}>
        {body}
      </button>
    );
  }
  return (
    <div className={classes} style={style}>
      {body}
    </div>
  );
}
