'use client';

// Field = label + control + hint + error, wired together: the control inside gets `id`, `aria-describedby` and
// `aria-invalid` from the Field (Input, Textarea, Select read the context), so callers write
//   <Field label="Product name" hint="As customers will see it" error={errors.name}><Input value={…} /></Field>
import { createContext, useContext, useId, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { brief } from '../brief';
import { cx } from '../cx';
import { IconAlert } from '../icons';
import s from './forms.module.css';

export interface FieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  required?: boolean;
}

const FieldContext = createContext<FieldControlProps | null>(null);

/** Props a control inside a Field should carry; explicit props on the control win. */
export function useFieldControl<P extends { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: unknown; required?: boolean }>(
  props: P,
): P {
  const field = useContext(FieldContext);
  if (!field) return props;
  const describedBy = [field['aria-describedby'], props['aria-describedby']].filter(Boolean).join(' ') || undefined;
  return {
    ...props,
    id: props.id ?? field.id,
    'aria-describedby': describedBy,
    'aria-invalid': props['aria-invalid'] ?? field['aria-invalid'],
    required: props.required ?? field.required,
  } as P;
}

export interface FieldProps {
  label: ReactNode;
  /** One short sentence under the control. */
  hint?: ReactNode;
  /** The error for this field (from validation or the API's `details[].field`). */
  error?: ReactNode;
  /** Adds a muted "(Optional)" after the label. */
  optional?: boolean;
  required?: boolean;
  /** Keep the label for screen readers only (a search box with a visible placeholder and icon). */
  labelHidden?: boolean;
  /** Control id; generated when omitted. */
  id?: string;
  className?: string;
  children: ReactNode;
}

export function Field({ label, hint: fullHint, error, optional, required, labelHidden, id, className, children }: FieldProps) {
  const hint = brief(fullHint, 64);
  const t = useT();
  const auto = useId();
  const controlId = id ?? `f${auto.replace(/:/g, '')}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const value: FieldControlProps = {
    id: controlId,
    'aria-describedby': [hintId, errorId].filter(Boolean).join(' ') || undefined,
    'aria-invalid': error ? true : undefined,
    required,
  };
  return (
    <div className={cx(s.field, className)}>
      <label htmlFor={controlId} className={cx(s.label, labelHidden && s.srOnly)}>
        {label}
        {optional && <span className={s.optional}> ({t('ui.optional')})</span>}
      </label>
      <FieldContext.Provider value={value}>{children}</FieldContext.Provider>
      {hint && (
        <p id={hintId} className={s.hint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={s.error}>
          <IconAlert size={14} />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
