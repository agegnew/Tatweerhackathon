import type { ComponentProps, ReactNode } from 'react';
import { cx } from '../cx';
import { Spinner } from '../feedback/spinner';
import s from './actions.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'green' | 'danger' | 'ghost';
export type ButtonSize = 's' | 'm' | 'l';

export interface ButtonStyle {
  /** primary = ink (one per screen); green = final positive money/goods confirmation; danger = inside a ConfirmSheet only. */
  variant?: ButtonVariant;
  /** s 40px, m 52px (default), l 56px (merchant primary: Sell, Show QR, Confirm at the counter). */
  size?: ButtonSize;
  /** Full width. */
  block?: boolean;
  className?: string;
}

/** Class names for styling a link (or any element) exactly like a Button. */
export function buttonClass({ variant = 'primary', size = 'm', block, className }: ButtonStyle = {}): string {
  return cx(s.button, s[variant], s[size], block && s.block, className);
}

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'className'>, ButtonStyle {
  /** Shows a spinner, sets aria-busy and disables the button; the label (or `loadingLabel`) stays, so the width holds. */
  loading?: boolean;
  loadingLabel?: ReactNode;
  iconStart?: ReactNode;
  iconEnd?: ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'm',
  block,
  className,
  loading = false,
  loadingLabel,
  iconStart,
  iconEnd,
  type = 'button',
  disabled,
  children,
  ...rest
}: ButtonProps) {
  const onInk = variant === 'primary' || variant === 'green' || variant === 'danger';
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, block, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner size={18} tone={onInk ? 'onInk' : 'ink'} /> : iconStart}
      {loading && loadingLabel ? loadingLabel : children}
      {!loading && iconEnd}
    </button>
  );
}
