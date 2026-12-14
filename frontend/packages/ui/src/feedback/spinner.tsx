import { cx } from '../cx';
import s from './feedback.module.css';

export interface SpinnerProps {
  /** Pixel size (default 18). */
  size?: number;
  /** `onInk` on dark buttons and bars. */
  tone?: 'ink' | 'onInk';
  /** When set, the spinner announces itself (role="status"); otherwise it is decorative and the parent announces. */
  label?: string;
  className?: string;
}

/** Checkout spinner: 2px ring, ink top. Static (still visible) under reduced motion. */
export function Spinner({ size = 18, tone = 'ink', label, className }: SpinnerProps) {
  const ring = <span className={cx(s.spinner, tone === 'onInk' && s.spinnerOnInk, className)} style={{ width: size, height: size }} aria-hidden="true" />;
  if (!label) return ring;
  return (
    <span role="status" className={s.spinnerWrap}>
      {ring}
      <span className={s.srOnly}>{label}</span>
    </span>
  );
}
