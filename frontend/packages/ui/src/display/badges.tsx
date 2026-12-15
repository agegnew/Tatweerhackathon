'use client';

import type { HTMLAttributes, ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { uiCopy } from '../copy';
import { cx } from '../cx';
import s from './display.module.css';

export type BadgeTone = 'neutral' | 'ink' | 'green' | 'info' | 'amber' | 'outline';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  children: ReactNode;
}

/** Small 22px label pill ("New", "Owner", "English"). For statuses use StatusChip. */
export function Badge({ tone = 'neutral', className, ...rest }: BadgeProps) {
  return <span className={cx(s.badge, s[`badge_${tone}`], className)} {...rest} />;
}

export interface CountBadgeProps {
  count: number;
  /** Full words for screen readers, e.g. "3 orders ready". */
  label: string;
  className?: string;
}

/** 18px green count (tab bars, nav items). Renders nothing at 0. */
export function CountBadge({ count, label, className }: CountBadgeProps) {
  if (count <= 0) return null;
  return (
    <span className={cx(s.count, className)} aria-label={label} role="img">
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** "Demo data" pill, always visible in every shell (FE-043). */
export function DemoBadge({ className }: { className?: string }) {
  const t = useT(uiCopy);
  return (
    <span className={cx(s.demoBadge, className)} title={t('demoDataTitle')}>
      {t('ui.demoData')}
    </span>
  );
}

export interface BrandMarkProps {
  /** Adds the app chip: "Business" (ink) or "Admin" (info). */
  app?: 'business' | 'admin';
  className?: string;
}

/** "ليوا Liwa" wordmark plus the app chip. Wrap it in the app's home link. */
export function BrandMark({ app, className }: BrandMarkProps) {
  const t = useT(uiCopy);
  return (
    <span className={cx(s.brand, className)}>
      <span className={s.brandArabic} lang="ar" dir="rtl">
        ليوا
      </span>
      <span lang="en">Liwa</span>
      {app && <span className={cx(s.appChip, app === 'admin' && s.appChipAdmin)}>{t(app === 'admin' ? 'appAdmin' : 'appBusiness')}</span>}
    </span>
  );
}
