'use client';

// Small form controls of the catalog: choice chips with an "Other…" text field (categories, units), and the AED
// money input (decimal keyboard, Latin digits, isolated "AED" prefix, reformatted on blur).
import { useId, useState, type ReactNode } from 'react';
import { Field, Input, Select, cx, type InputProps } from '@liwa/ui';
import { IconAlert } from '@liwa/ui/icons';
import { minorToInput, parseAedToMinor } from './model';
import c from './catalog.module.css';

export interface ChipOption {
  value: string;
  label: string;
}

export interface ChipChoiceProps {
  label: ReactNode;
  options: readonly ChipOption[];
  /** A known option's value, or free text typed after "Other…". */
  value: string;
  onChange: (value: string) => void;
  /** Label of the "Other…" chip; omit to offer only the listed options. */
  otherChip?: string;
  /** Label of the free-text field. */
  otherLabel?: string;
  otherMaxLength?: number;
  error?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

/** One choice out of a few, as large chips (≥ 44 px). Buttons with aria-pressed in a labelled group. */
export function ChipChoice({ label, options, value, onChange, otherChip, otherLabel, otherMaxLength = 100, error, hint, disabled }: ChipChoiceProps) {
  const id = useId().replace(/:/g, '');
  const known = options.some((o) => o.value === value);
  const [otherOpen, setOtherOpen] = useState(!known && value.trim() !== '');
  // Focus the "Other" field only when the merchant taps Other, never on load (it would pop the phone keyboard).
  const [focusOther, setFocusOther] = useState(false);
  const showOther = !!otherChip && !known && (otherOpen || value.trim() !== '');
  return (
    <div className={c.chipField}>
      <span id={`${id}-label`} className={c.chipLegend}>
        {label}
      </span>
      <div role="group" aria-labelledby={`${id}-label`} aria-describedby={hint ? `${id}-hint` : undefined} className={c.chips}>
        {options.map((o) => {
          const on = !showOther && value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              className={c.chip}
              aria-pressed={on}
              disabled={disabled}
              onClick={() => {
                setOtherOpen(false);
                onChange(o.value);
              }}
            >
              {o.label}
            </button>
          );
        })}
        {otherChip && (
          <button
            type="button"
            className={c.chip}
            aria-pressed={showOther}
            disabled={disabled}
            onClick={() => {
              setOtherOpen(true);
              setFocusOther(true);
              if (known) onChange('');
            }}
          >
            {otherChip}
          </button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className={c.fieldHint}>
          {hint}
        </p>
      )}
      {showOther ? (
        <Field label={otherLabel ?? otherChip} error={error}>
          <Input value={known ? '' : value} onChange={(e) => onChange(e.target.value)} maxLength={otherMaxLength} disabled={disabled} autoComplete="off" enterKeyHint="next" autoFocus={focusOther} />
        </Field>
      ) : (
        error && (
          <p className={c.fieldError}>
            <IconAlert size={14} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )
      )}
    </div>
  );
}

export interface MoneyInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'inputMode'> {
  value: string;
  onChange: (value: string) => void;
}

/** Price in AED as typed text; parse with parseAedToMinor on submit. Shown "30.00" after leaving the field. */
export function MoneyInput({ value, onChange, onBlur, className, ...rest }: MoneyInputProps) {
  return (
    <Input
      {...rest}
      className={cx(c.money, className)}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      enterKeyHint="next"
      dir="ltr"
      startAdornment="AED"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => {
        const minor = parseAedToMinor(value);
        if (minor !== null) onChange(minorToInput(minor));
        onBlur?.(e);
      }}
    />
  );
}

export interface PickerOption {
  value: string;
  label: string;
}

/** A short choice that filters the screen: chips up to 4 options (thumb-friendly), a native select beyond. */
export function QuickPicker({ label, options, value, onChange }: { label: string; options: readonly PickerOption[]; value: string; onChange: (value: string) => void }) {
  const id = useId().replace(/:/g, '');
  if (options.length > 4) {
    return (
      <Field label={label} className={c.pickerSelect}>
        <Select value={value} onChange={(e) => onChange(e.target.value)} options={options} />
      </Field>
    );
  }
  return (
    <div className={c.chipField}>
      <span id={`${id}-label`} className={c.chipLegend}>
        {label}
      </span>
      <div role="group" aria-labelledby={`${id}-label`} className={c.chips}>
        {options.map((o) => (
          <button key={o.value} type="button" className={c.chip} aria-pressed={o.value === value} onClick={() => onChange(o.value)} dir="auto">
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Whole-number input (stock counts): numeric keyboard, Latin digits, left-to-right. */
export function CountInput({ value, onChange, ...rest }: Omit<InputProps, 'value' | 'onChange' | 'type' | 'inputMode'> & { value: string; onChange: (value: string) => void }) {
  return (
    <Input
      {...rest}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      dir="ltr"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
