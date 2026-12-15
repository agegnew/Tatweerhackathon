'use client';

// − [ 50 ] + : a whole-number input with 48px buttons (typing a large number beats tapping +50 times). Put it inside
// a <Field> so the label, hint and error are wired to the input. 16px text, numeric keyboard.
import { useT } from '@liwa/i18n';
import { Input } from '@liwa/ui';
import { IconMinus, IconPlus } from '@liwa/ui/icons';
import { campCopy } from './copy';
import { parseWhole } from './commitment';
import s from './campaigns.module.css';

export interface NumberFieldProps {
  value: string;
  onChange: (value: string) => void;
  min: number;
  max: number;
  /** Name for the button labels ("One less: Dates pack"). */
  name?: string;
  disabled?: boolean;
}

export function NumberField({ value, onChange, min, max, name, disabled }: NumberFieldProps) {
  const t = useT(campCopy);
  const n = parseWhole(value);
  const step = (delta: number) => {
    const base = n ?? (delta > 0 ? min - 1 : min + 1);
    onChange(String(Math.min(max, Math.max(min, base + delta))));
  };
  return (
    <div className={s.number}>
      <button
        type="button"
        className={s.numberButton}
        aria-label={name ? `${t('form.decrease')}: ${name}` : t('form.decrease')}
        disabled={disabled || (n !== null && n <= min)}
        onClick={() => step(-1)}
      >
        <IconMinus size={18} />
      </button>
      <Input
        className={s.numberInput}
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        enterKeyHint="next"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/[^\d٠-٩۰-۹]/g, '').slice(0, 9))}
      />
      <button
        type="button"
        className={s.numberButton}
        aria-label={name ? `${t('form.increase')}: ${name}` : t('form.increase')}
        disabled={disabled || (n !== null && n >= max)}
        onClick={() => step(1)}
      >
        <IconPlus size={18} />
      </button>
    </div>
  );
}
