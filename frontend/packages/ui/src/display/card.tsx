import type { HTMLAttributes } from 'react';
import { cx } from '../cx';
import s from './display.module.css';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'li' | 'aside';
  /** Padding 1.25rem and a 1rem grid gap (Nati's `.cardPad`). */
  pad?: boolean;
  /** Hover lift for clickable cards (put the link or button inside). */
  interactive?: boolean;
}

/** Surface card: radius 24, hairline + small shadow. */
export function Card({ as: Tag = 'div', pad, interactive, className, ...rest }: CardProps) {
  return <Tag className={cx(s.card, pad && s.cardPad, interactive && s.cardInteractive, className)} {...rest} />;
}
