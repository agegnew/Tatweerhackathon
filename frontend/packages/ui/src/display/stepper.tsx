'use client';

import type { ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { uiCopy } from '../copy';
import { cx } from '../cx';
import { IconCheck, IconMinus, IconPlus } from '../icons';
import s from './display.module.css';

export interface QuantityStepperProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /** Item name for the button labels ("Add one more Saffron dates"). */
  name?: string;
  variant?: 'secondary' | 'ink';
  disabled?: boolean;
  className?: string;
}

/** − value + with 44px buttons; the value is announced politely. */
export function QuantityStepper({ value, onChange, min = 0, max, name, variant = 'secondary', disabled, className }: QuantityStepperProps) {
  const t = useT(uiCopy);
  const canDec = !disabled && value > min;
  const canInc = !disabled && (max === undefined || value < max);
  return (
    <span className={cx(s.stepper, variant === 'ink' && s.stepperInk, className)} role="group" aria-label={name ?? t('quantity')}>
      <button
        type="button"
        className={s.stepperButton}
        aria-label={name ? t('decrease', { name }) : t('decreasePlain')}
        disabled={!canDec}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        <IconMinus size={16} />
      </button>
      <output className={s.stepperValue} aria-live="polite">
        {value}
      </output>
      <button
        type="button"
        className={s.stepperButton}
        aria-label={name ? t('increase', { name }) : t('increasePlain')}
        disabled={!canInc}
        onClick={() => onChange(max === undefined ? value + 1 : Math.min(max, value + 1))}
      >
        <IconPlus size={16} />
      </button>
    </span>
  );
}

/** Short name used in the task list. */
export const Stepper = QuantityStepper;

export interface ProgressStepsProps {
  steps: ReadonlyArray<{ key: string; label: ReactNode }>;
  /** Index of the current step; earlier steps are done. Use `steps.length` when everything is done. */
  current: number;
  /** Accessible name of the list, e.g. "Order progress". */
  label: string;
  className?: string;
}

/** Order timeline / checkout progress: N columns, done = green tick, current = ink dot + aria-current="step". */
export function ProgressSteps({ steps, current, label, className }: ProgressStepsProps) {
  const t = useT(uiCopy);
  return (
    <ol className={cx(s.steps, className)} aria-label={label} style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((step, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li key={step.key} className={s.step} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            <span className={s.stepTick} aria-hidden="true">
              {state === 'done' && <IconCheck size={13} strokeWidth={2.5} />}
            </span>
            <span className={s.stepLabel}>{step.label}</span>
            <span className={s.srOnly}>{t('stepOf', { current: i + 1, total: steps.length })}</span>
          </li>
        );
      })}
    </ol>
  );
}
