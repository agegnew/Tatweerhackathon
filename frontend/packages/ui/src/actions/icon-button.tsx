import type { ComponentProps, ReactNode } from 'react';
import { cx } from '../cx';
import s from './actions.module.css';

export type IconButtonVariant = 'plain' | 'frost' | 'secondary' | 'ink';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'aria-label' | 'children'> {
  /** Required: the button shows only an icon, so this is its accessible name. */
  label: string;
  /** The icon, e.g. `<IconClose />`. */
  children: ReactNode;
  variant?: IconButtonVariant;
  /** 44px (default) or 36px visual size; the touch target stays 44px either way. */
  size?: 'm' | 's';
  /** Small dot on the corner (unread, new). Describe it in `label` too. */
  dot?: boolean;
}

/** 44×44 round icon button. `label` is enforced by the type. */
export function IconButton({ label, children, variant = 'plain', size = 'm', dot, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button type={type} aria-label={label} title={label} className={cx(s.iconButton, s[`icon_${variant}`], size === 's' && s.iconSmall, className)} {...rest}>
      {children}
      {dot && <span className={s.dot} aria-hidden="true" />}
    </button>
  );
}
