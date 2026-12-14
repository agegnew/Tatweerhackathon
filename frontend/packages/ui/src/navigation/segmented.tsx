'use client';

import { useRef, type ReactNode } from 'react';
import { cx } from '../cx';
import { nextIndex } from './roving';
import s from './navigation.module.css';

export interface SegmentOption<V extends string> {
  value: V;
  label: ReactNode;
  /** Language of the label when it differs from the page ("العربية" in an English page). */
  lang?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps<V extends string> {
  options: ReadonlyArray<SegmentOption<V>>;
  value: V;
  onChange: (value: V) => void;
  /** Accessible name of the group ("Language", "Show"). */
  label: string;
  /** Stretch to the container width (default true). */
  block?: boolean;
  className?: string;
}

/**
 * 2–4 mutually exclusive choices that filter or switch something on the same screen (role="radiogroup"). For more
 * options use chips; for switching panels use Tabs.
 */
export function SegmentedControl<V extends string>({ options, value, onChange, label, block = true, className }: SegmentedControlProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(s.segmented, block && s.segmentedBlock, className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o, i) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={i === selected ? 0 : -1}
            lang={o.lang}
            disabled={o.disabled}
            className={s.segment}
            onClick={() => !checked && onChange(o.value)}
            onKeyDown={(e) => {
              const next = nextIndex(e, i, options.length);
              if (next === null) return;
              e.preventDefault();
              const target = options[next];
              if (target.disabled) return;
              refs.current[next]?.focus();
              onChange(target.value);
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
