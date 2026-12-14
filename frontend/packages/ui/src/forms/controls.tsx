'use client';

import { useId, type ComponentProps, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { uiCopy } from '../copy';
import { cx } from '../cx';
import { IconChevronDown, IconSearch } from '../icons';
import { Field, useFieldControl, type FieldProps } from './field';
import s from './forms.module.css';

const LTR_TYPES = new Set(['email', 'tel', 'url', 'number']);

export interface InputProps extends ComponentProps<'input'> {
  /** Error look without a Field (inside a Field, the Field's error sets it). */
  invalid?: boolean;
  /** Text before the value inside the box, e.g. "AED". */
  startAdornment?: ReactNode;
}

/** Text input in Nati's `.input` look. Emails, phone numbers, URLs and numbers stay left-to-right in Arabic. */
export function Input({ className, invalid, startAdornment, type = 'text', dir, ...rest }: InputProps) {
  const props = useFieldControl({ ...rest, 'aria-invalid': invalid ? (true as const) : rest['aria-invalid'] });
  const input = (
    <input
      type={type}
      dir={dir ?? (LTR_TYPES.has(type) ? 'ltr' : undefined)}
      className={cx(s.input, startAdornment ? s.inputBare : undefined, !startAdornment && className)}
      {...props}
    />
  );
  if (!startAdornment) return input;
  const invalidNow = props['aria-invalid'] === true || props['aria-invalid'] === 'true';
  return (
    <span className={cx(s.inputWrap, className)} data-invalid={invalidNow ? '' : undefined}>
      <bdi className={s.prefix}>{startAdornment}</bdi>
      {input}
    </span>
  );
}

export interface TextFieldProps extends Omit<InputProps, 'id'>, Pick<FieldProps, 'label' | 'hint' | 'error' | 'optional' | 'labelHidden'> {
  id?: string;
  fieldClassName?: string;
}

/** Field + Input in one: `<TextField label="Email" type="email" value={…} onChange={…} error={…} />`. */
export function TextField({ label, hint, error, optional, labelHidden, id, required, fieldClassName, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error} optional={optional} labelHidden={labelHidden} id={id} required={required} className={fieldClassName}>
      <Input {...input} />
    </Field>
  );
}

export interface TextareaProps extends ComponentProps<'textarea'> {
  invalid?: boolean;
  /** Show "120 / 2000" under the box (needs `maxLength`). */
  showCount?: boolean;
}

export function Textarea({ className, invalid, showCount, maxLength, value, defaultValue, ...rest }: TextareaProps) {
  const t = useT(uiCopy);
  const props = useFieldControl({ ...rest, 'aria-invalid': invalid ? (true as const) : rest['aria-invalid'] });
  const textarea = (
    <textarea className={cx(s.input, s.textarea, !showCount && className)} maxLength={maxLength} value={value} defaultValue={defaultValue} {...props} />
  );
  if (!showCount || !maxLength) return textarea;
  const length = String(value ?? defaultValue ?? '').length;
  const near = length >= maxLength * 0.9;
  return (
    <span className={cx(s.textareaWrap, className)}>
      {textarea}
      <span className={cx(s.counter, length >= maxLength && s.counterOver)} aria-live={near ? 'polite' : 'off'}>
        {t('characters', { count: length, max: maxLength })}
      </span>
    </span>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends ComponentProps<'select'> {
  invalid?: boolean;
  /** Options as data; or pass <option> children. */
  options?: readonly SelectOption[];
  /** First, empty choice ("Choose…"). */
  placeholder?: string;
}

/** Native <select> in the Input look, with a chevron at the inline end. */
export function Select({ className, invalid, options, placeholder, children, ...rest }: SelectProps) {
  const props = useFieldControl({ ...rest, 'aria-invalid': invalid ? (true as const) : rest['aria-invalid'] });
  return (
    <span className={cx(s.selectWrap, className)}>
      <select className={cx(s.input, s.select)} {...props}>
        {placeholder !== undefined && (
          <option value="" disabled={props.required}>
            {placeholder}
          </option>
        )}
        {options?.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
        {children}
      </select>
      <IconChevronDown size={18} className={s.selectIcon} />
    </span>
  );
}

export interface SearchFieldProps extends Omit<ComponentProps<'input'>, 'type'> {
  /** Required: announced to screen readers (the box shows only an icon and a placeholder). */
  label: string;
}

/** Explore-style search box: 50px, search icon, visually hidden label. */
export function SearchField({ label, className, id, ...rest }: SearchFieldProps) {
  const auto = useId();
  const inputId = id ?? `s${auto.replace(/:/g, '')}`;
  return (
    <span className={cx(s.search, className)}>
      <label htmlFor={inputId} className={s.srOnly}>
        {label}
      </label>
      <IconSearch size={20} className={s.searchIcon} />
      <input id={inputId} type="search" className={s.searchInput} enterKeyHint="search" {...rest} />
    </span>
  );
}
