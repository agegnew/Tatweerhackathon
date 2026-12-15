'use client';

// "Simulated" chip (biz-money §2): neutral dashed outline, a small flask and the word. Every simulated amount and
// status gets one, so nobody mistakes demo money for real money. Text + icon, never colour alone.
import { useT } from '@liwa/i18n';
import { cx } from '@liwa/ui';
import { moneyCopy } from './copy';
import k from './kit.module.css';

function Flask({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6" />
      <path d="M10 3v6.2L4.6 18.1A2 2 0 0 0 6.3 21h11.4a2 2 0 0 0 1.7-2.9L14 9.2V3" />
      <path d="M7.5 15h9" />
    </svg>
  );
}

export function SimBadge({ className, size = 'm' }: { className?: string; size?: 's' | 'm' }) {
  const t = useT(moneyCopy);
  return (
    <span className={cx(k.sim, size === 's' && k.simSmall, className)} title={t('sim.title')}>
      <Flask size={size === 's' ? 12 : 13} />
      <span>{t('sim.badge')}</span>
    </span>
  );
}
