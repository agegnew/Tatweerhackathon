'use client';

import type { ReactNode } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { formatAed, type DateInput, type DateStyle } from '@liwa/utils';
import { useCountdown } from '@liwa/utils/hooks';
import { uiCopy } from '../copy';
import { cx } from '../cx';
import s from './data.module.css';

export interface MoneyTextProps {
  /** Integer minor units (fils): 20000 → "AED 200.00" / "‏200.00 د.إ.‏". Display only; never sum for a decision. */
  minor: number;
  currency?: string;
  className?: string;
}

/** Money in <bdi> (isolated, not forced LTR: the Arabic form is RTL-shaped), tabular digits, Latin digits in Arabic. */
export function MoneyText({ minor, currency, className }: MoneyTextProps) {
  const { locale } = useLocale();
  return <bdi className={cx(s.tabular, className)}>{formatAed(minor, locale, { currency })}</bdi>;
}

/** Alias used by platform-fe. */
export const Money = MoneyText;

/** Codes, references (LW-…), phone numbers, emails, tokens: always left-to-right, isolated from Arabic text. */
export function Ltr({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={className}>
      {children}
    </bdi>
  );
}

export interface DateTextProps {
  value: DateInput | null | undefined;
  /** short "13 Dec" · medium "13 Dec 2026" (default) · long · weekday · time · dateTime · relative ("in 4 min"). */
  format?: DateStyle | 'time' | 'dateTime' | 'relative';
  className?: string;
}

/** A date in UAE time (Asia/Dubai), in <time dateTime>. */
export function DateText({ value, format = 'medium', className }: DateTextProps) {
  const f = useFormat();
  if (value === null || value === undefined || value === '') return null;
  const text = format === 'time' ? f.time(value) : format === 'dateTime' ? f.dateTime(value) : format === 'relative' ? f.relative(value) : f.date(value, format);
  const iso = value instanceof Date ? value.toISOString() : typeof value === 'number' ? new Date(value).toISOString() : value;
  return (
    <time dateTime={iso} className={className}>
      {text}
    </time>
  );
}

export interface CountdownProps {
  /** ISO instant from the server. */
  until: string | null | undefined;
  onEnd?: () => void;
  /** Server time minus client time (ms), when known. */
  skewMs?: number;
  className?: string;
}

/** "4:59" (tabular). Amber under 60 s, danger at 0. Announces politely only at 60 s and at 0, never every tick. */
export function Countdown({ until, onEnd, skewMs, className }: CountdownProps) {
  const t = useT(uiCopy);
  const { secondsLeft, expired, label } = useCountdown(until, { onEnd, skewMs });
  if (secondsLeft === null) return <span className={cx(s.countdown, className)} aria-hidden="true" />;
  const tone = expired ? s.countdownDanger : secondsLeft <= 60 ? s.countdownAmber : undefined;
  const announce = expired ? t('timeUp') : secondsLeft <= 60 && secondsLeft > 55 ? t('oneMinuteLeft') : '';
  return (
    <span className={cx(s.countdown, tone, className)}>
      <span aria-hidden="true">{label}</span>
      <span className={s.srOnly}>{t('timeLeft', { time: label })}</span>
      <span className={s.srOnly} role="status">
        {announce}
      </span>
    </span>
  );
}
