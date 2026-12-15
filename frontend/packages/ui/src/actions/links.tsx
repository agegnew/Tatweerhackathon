'use client';

import type { ComponentProps, ReactNode } from 'react';
import { cx } from '../cx';
import { ICON_FLIP_RTL, IconChevronLeft } from '../icons';
import { useLinkComponent } from '../provider';
import { buttonClass, type ButtonStyle } from './button';
import s from './actions.module.css';

interface LinkBase extends Omit<ComponentProps<'a'>, 'href' | 'className'> {
  href: string;
  /** Another app (`/`, `/business`, `/admin`) or another site: renders a plain <a> instead of the app's router link. */
  external?: boolean;
  className?: string;
}

export interface ButtonLinkProps extends LinkBase, ButtonStyle {
  iconStart?: ReactNode;
  iconEnd?: ReactNode;
}

/** A link that looks like a Button (navigation, not an action). */
export function ButtonLink({ href, external, variant, size, block, className, iconStart, iconEnd, children, ...rest }: ButtonLinkProps) {
  const Link = useLinkComponent(external);
  return (
    <Link href={href} className={buttonClass({ variant, size, block, className })} {...rest}>
      {iconStart}
      {children}
      {iconEnd}
    </Link>
  );
}

export type TextLinkProps = LinkBase;

/** Underlined inline link (Nati's `.link`), with a 44px hit area that does not change the layout. */
export function TextLink({ href, external, className, children, ...rest }: TextLinkProps) {
  const Link = useLinkComponent(external);
  return (
    <Link href={href} className={cx(s.textLink, className)} {...rest}>
      {children}
    </Link>
  );
}

export type BackLinkProps = LinkBase;

/** "◀ Orders" pill above a detail page. 36px tall with an invisible 44px target; the chevron mirrors in RTL. */
export function BackLink({ href, external, className, children, ...rest }: BackLinkProps) {
  const Link = useLinkComponent(external);
  return (
    <Link href={href} className={cx(s.back, className)} {...rest}>
      <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
      <span>{children}</span>
    </Link>
  );
}
