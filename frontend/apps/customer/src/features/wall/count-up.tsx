'use client';

import { useEffect, useRef } from 'react';

const COUNT_MS = 900;

/** A number that runs to its new value. It writes the text itself: 60 React renders a second would be wasted work. */
export function CountUp({ value, format }: { value: number; format: (value: number) => string }) {
  const node = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);

  useEffect(() => {
    const el = node.current;
    if (!el) return;
    const from = shown.current;
    const set = (n: number) => {
      shown.current = n;
      el.textContent = format(n);
    };
    if (from === null || from === value || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      set(value);
      return;
    }
    const started = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - started) / COUNT_MS);
      set(Math.round(from + (value - from) * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, format]);

  return <span ref={node} />;
}
