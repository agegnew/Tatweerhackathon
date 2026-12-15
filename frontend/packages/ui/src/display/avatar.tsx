import { cx } from '../cx';
import s from './display.module.css';

const PALETTE = ['#17392f', '#8a5414', '#4a3c8c', '#2f5d6b'];

/** Stable colour for an id (same hash as the customer core/format.ts toneFor). */
export function toneFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

const DEMO_EN = /^demo\s+/i;
const DEMO_AR = /\s*(التجريبي|التجريبية|تجريبي|تجريبية)$/;

/** First letter of a name, without the "Demo " prefix or the Arabic "تجريبي" suffix. */
export function initialOf(name: string | null | undefined): string {
  const clean = (name ?? '').trim().replace(DEMO_EN, '').replace(DEMO_AR, '').trim();
  return clean ? Array.from(clean)[0].toLocaleUpperCase() : '·';
}

export interface AvatarProps {
  /** The person's display name (only its first letter is shown). */
  name: string | null | undefined;
  /** Pixel size, default 40. */
  size?: number;
  /** When set, the avatar is announced ("Signed in as Mariam"); otherwise it is decorative. */
  label?: string;
  className?: string;
}

/** Ink circle with an initial (Nati's `.avatar`). */
export function Avatar({ name, size = 40, label, className }: AvatarProps) {
  return (
    <span
      className={cx(s.avatar, className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {initialOf(name)}
    </span>
  );
}

export interface InitialTileProps {
  /** Business or product id: picks the colour. */
  id: string;
  name: string | null | undefined;
  size?: 40 | 48 | 56 | 64;
  className?: string;
}

/** Square tile for a business or product without media (never a stock photo for merchant goods). Decorative. */
export function InitialTile({ id, name, size = 48, className }: InitialTileProps) {
  const radius = size >= 64 ? 16 : size >= 56 ? 14 : 12;
  return (
    <span
      className={cx(s.tile, className)}
      style={{ width: size, height: size, borderRadius: radius, background: toneFor(id), fontSize: Math.round(size * 0.4) }}
      aria-hidden="true"
    >
      {initialOf(name)}
    </span>
  );
}
