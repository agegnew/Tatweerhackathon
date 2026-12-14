'use client';

import type { ReactNode } from 'react';
import { useStatusLabel, type StatusEnum } from '@liwa/i18n';
import { cx } from '../cx';
import { IconAlert, IconCheck, IconClock } from '../icons';
import { statusTone, type Tone } from './tones';
import s from './display.module.css';

interface ChipBase {
  /** s = 22px (dense rows), m = 26px (default). */
  size?: 's' | 'm';
  className?: string;
}

/** Free form: you choose the tone and the words. */
interface ToneChipProps extends ChipBase {
  tone: Tone;
  label: ReactNode;
  family?: never;
  value?: never;
}

/** From an API enum: `<StatusChip family="Order" value={order.status} />` (label from @liwa/i18n, tone from TONES). */
interface EnumChipProps extends ChipBase {
  family: StatusEnum;
  value: string | null | undefined;
  /** Override the table's tone (rare). */
  tone?: Tone;
  /** Override the label for this context (keep the tone). */
  label?: ReactNode;
}

export type StatusChipProps = ToneChipProps | EnumChipProps;

function Mark({ tone, size }: { tone: Tone; size: number }) {
  if (tone === 'success') return <IconCheck size={size} strokeWidth={2.25} />;
  if (tone === 'pending') return <IconClock size={size} strokeWidth={2} />;
  if (tone === 'danger') return <IconAlert size={size} strokeWidth={2} />;
  if (tone === 'info') return <span className={s.chipDot} aria-hidden="true" />;
  return null;
}

/** Status pill: text + leading mark + colour (13-UI-UX §2, §14). */
export function StatusChip(props: StatusChipProps) {
  const statusLabel = useStatusLabel();
  const { size = 'm', className } = props;
  let tone: Tone;
  let label: ReactNode;
  if (props.family !== undefined) {
    if (!props.value) return null;
    tone = props.tone ?? statusTone(props.family, props.value);
    label = props.label ?? statusLabel(props.family, props.value);
  } else {
    tone = props.tone;
    label = props.label;
  }
  return (
    <span className={cx(s.chip, s[`tone_${tone}`], size === 's' && s.chipSmall, className)} data-tone={tone}>
      <Mark tone={tone} size={size === 's' ? 12 : 13} />
      <span>{label}</span>
    </span>
  );
}

/** Alias used by the design spec and biz-sell. */
export const StatusBadge = StatusChip;
