'use client';

// Countdown to a server deadline (QR codes, reserved rewards, OTP cooldowns). The deadline is an ISO instant from the
// API; pass `skewMs` (server time − client time) when the screen knows it, so a phone with a wrong clock still counts right.
import { useEffect, useEffectEvent } from 'react';
import { formatClock } from '../datetime';
import { useNow } from './use-now';

export interface CountdownOptions {
  /** Called once when the countdown reaches zero. */
  onEnd?: () => void;
  /** Server time minus client time, in ms (default 0). */
  skewMs?: number;
}

export interface Countdown {
  /** Whole seconds left (rounded up); 0 when expired; null until mounted or without a deadline. */
  secondsLeft: number | null;
  /** True once the deadline has passed. False while unknown. */
  expired: boolean;
  /** "4:59" (tabular); empty while unknown. */
  label: string;
}

function toMs(until: string | number | Date | null | undefined): number | null {
  if (until === null || until === undefined || until === '') return null;
  const t = until instanceof Date ? until.getTime() : typeof until === 'number' ? until : Date.parse(until);
  return Number.isNaN(t) ? null : t;
}

/** `const { label, expired } = useCountdown(code.expiresAt, { onEnd: refresh })`. */
export function useCountdown(until: string | number | Date | null | undefined, options: CountdownOptions = {}): Countdown {
  const now = useNow();
  const deadline = toMs(until);
  const secondsLeft = now === null || deadline === null ? null : Math.max(0, Math.ceil((deadline - (now + (options.skewMs ?? 0))) / 1000));
  const expired = secondsLeft === 0;

  const fireEnd = useEffectEvent(() => options.onEnd?.());
  useEffect(() => {
    if (expired) fireEnd();
  }, [expired, deadline]);

  return { secondsLeft, expired, label: secondsLeft === null ? '' : formatClock(secondsLeft) };
}
