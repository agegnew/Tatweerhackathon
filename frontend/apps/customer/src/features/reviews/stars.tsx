'use client';

// Stars: a read-only rating (with half stars for averages) and the accessible rating input.
// The input is five real radio buttons in a fieldset, drawn as stars: Tab enters the group, arrow keys move between
// them (native radio behaviour), each has a spoken label ("4 stars, Very good"), and the chosen word shows below.
import { useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { IconStar } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { reviewsCopy } from './copy';
import { RATINGS, levelOf, type Rating } from './reviews-api';
import r from './reviews.module.css';

export function Stars({ value, size = 16, label, className }: { value: number; size?: number; label?: string; className?: string }) {
  const t = useT(reviewsCopy);
  const f = useFormat();
  const spoken = label ?? t('stars', { rating: f.number(value, { maximumFractionDigits: 1 }) });
  return (
    <span className={`${r.stars} ${className ?? ''}`} role="img" aria-label={spoken}>
      {RATINGS.map((i) => {
        const fill = value >= i - 0.25 ? 'full' : value >= i - 0.75 ? 'half' : 'empty';
        return (
          <span key={i} className={r.star}>
            <IconStar size={size} fill={fill === 'full' ? 'currentColor' : 'none'} />
            {fill === 'half' && (
              <span className={r.starHalf}>
                <IconStar size={size} fill="currentColor" />
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
}

export interface StarInputProps {
  name: string;
  value: Rating | null;
  onChange: (rating: Rating) => void;
  disabled?: boolean;
  /** id of an element describing an error with the rating. */
  errorId?: string;
}

export function StarInput({ name, value, onChange, disabled, errorId }: StarInputProps) {
  const t = useT(reviewsCopy);
  const [hover, setHover] = useState<Rating | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <fieldset className={r.starField} disabled={disabled} aria-describedby={errorId}>
      <legend className={u.srOnly}>{t('form.legend')}</legend>
      <div className={r.starRow} onPointerLeave={() => setHover(null)}>
        {RATINGS.map((n) => (
          <label key={n} className={`${r.starOption} ${shown >= n ? r.starOn : ''}`} onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(n)}>
            <input type="radio" className={r.starRadio} name={name} value={n} checked={value === n} onChange={() => onChange(n)} />
            <IconStar size={34} fill={shown >= n ? 'currentColor' : 'none'} />
            <span className={u.srOnly}>{t('starOption', { count: n, word: t(`levels.${levelOf(n)}`) })}</span>
          </label>
        ))}
      </div>
      <p className={r.starWord} aria-live="polite">
        {value ? t(`levels.${levelOf(value)}`) : ''}
      </p>
    </fieldset>
  );
}
