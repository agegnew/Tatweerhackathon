'use client';

import { useId, type ComponentProps, type ReactNode } from 'react';
import { brief } from '../brief';
import { cx } from '../cx';
import { IconCheck } from '../icons';
import s from './forms.module.css';

export interface CheckboxProps extends Omit<ComponentProps<'input'>, 'type'> {
  label: ReactNode;
  /** One muted line under the label. */
  description?: ReactNode;
}

/** Native checkbox in a 44px-tall row; the whole row is the target. */
export function Checkbox({ label, description: fullDescription, className, id, ...rest }: CheckboxProps) {
  const description = brief(fullDescription, 60);
  const auto = useId();
  const inputId = id ?? `c${auto.replace(/:/g, '')}`;
  const descId = description ? `${inputId}-desc` : undefined;
  return (
    <label htmlFor={inputId} className={cx(s.check, className)}>
      <input id={inputId} type="checkbox" className={s.checkInput} aria-describedby={descId} {...rest} />
      <span className={s.checkText}>
        <span className={s.checkLabel}>{label}</span>
        {description && (
          <span id={descId} className={s.checkDesc}>
            {description}
          </span>
        )}
      </span>
    </label>
  );
}

export interface ToggleProps extends Omit<ComponentProps<'button'>, 'onChange' | 'children' | 'role'> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
}

/** On/off switch (`role="switch"`). The whole 52px row is tappable; the thumb moves to the inline end, so it mirrors in RTL. */
export function Toggle({ checked, onChange, label, description: fullDescription, className, disabled, id, ...rest }: ToggleProps) {
  const description = brief(fullDescription, 60);
  const auto = useId();
  const base = id ?? `t${auto.replace(/:/g, '')}`;
  return (
    <button
      type="button"
      role="switch"
      id={base}
      aria-checked={checked}
      aria-labelledby={`${base}-label`}
      aria-describedby={description ? `${base}-desc` : undefined}
      disabled={disabled}
      className={cx(s.switchRow, className)}
      onClick={() => onChange(!checked)}
      {...rest}
    >
      <span className={s.checkText}>
        <span id={`${base}-label`} className={s.checkLabel}>
          {label}
        </span>
        {description && (
          <span id={`${base}-desc`} className={s.checkDesc}>
            {description}
          </span>
        )}
      </span>
      <span className={s.track} aria-hidden="true">
        <span className={s.thumb}>{checked && <IconCheck size={13} />}</span>
      </span>
    </button>
  );
}

/** Alias: the design spec calls it Switch. */
export const Switch = Toggle;
