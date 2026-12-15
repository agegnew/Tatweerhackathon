'use client';

// The report period of Impact and Insights (admin-programs §2.1): presets in the region's calendar, or two local days.
// The choice lives in the URL as ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive local days); the API gets ISO instants with
// the region's offset, `to` exclusive (regionWindow). One row of chips above everything it scopes (dataviz rule).
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { Button, Field, Input, Notice, Sheet } from '@liwa/ui';
import { IconCalendar } from '@liwa/ui/icons';
import { customPeriod, formatPeriod, localDateOf, localPeriod, validateRange, type Period, type PeriodPreset } from '@liwa/utils';
import { useRegion } from '@/core/region';
import { FilterChips } from '@/core/ui/bits';
import { programsCopy } from './copy';
import s from './programs.module.css';

export type PickerPreset = Extract<PeriodPreset, 'today' | '7d' | '30d' | 'festival'>;
const PRESETS: readonly PickerPreset[] = ['today', '7d', '30d', 'festival'];

export interface PeriodState {
  period: Period;
  choosePreset: (preset: PickerPreset) => void;
  chooseRange: (fromDate: string, toDate: string) => void;
}

/** The period from the URL (default: last 30 days), plus setters that replace the URL without scrolling. */
export function usePeriod(defaultPreset: PickerPreset = '30d'): PeriodState {
  const { zone } = useRegion();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const fromQ = params.get('from');
  const toQ = params.get('to');

  const period = useMemo<Period>(() => {
    if (fromQ && toQ && validateRange(fromQ, toQ) === null) {
      const preset = PRESETS.find((p) => {
        const x = localPeriod(p, zone);
        return x.fromDate === fromQ && x.toDate === toQ;
      });
      return preset ? localPeriod(preset, zone) : customPeriod(fromQ, toQ, zone);
    }
    return localPeriod(defaultPreset, zone);
  }, [fromQ, toQ, zone, defaultPreset]);

  const chooseRange = useCallback(
    (fromDate: string, toDate: string) => {
      const q = new URLSearchParams(params.toString());
      q.set('from', fromDate);
      q.set('to', toDate);
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );
  const choosePreset = useCallback(
    (preset: PickerPreset) => {
      const x = localPeriod(preset, zone);
      chooseRange(x.fromDate, x.toDate);
    },
    [zone, chooseRange],
  );
  return { period, choosePreset, chooseRange };
}

type Choice = PickerPreset | 'custom';

/** Chips: Today · Last 7 days · Last 30 days · Festival season · Custom…, and the range in words under them. */
export function PeriodPicker({ state }: { state: PeriodState }) {
  const t = useT(programsCopy);
  const { locale } = useLocale();
  const { period, choosePreset, chooseRange } = state;
  const [open, setOpen] = useState(false);
  const current: Choice = period.preset === 'custom' ? 'custom' : (period.preset as PickerPreset);
  const options = [
    ...PRESETS.map((p) => ({ value: p as Choice, label: t(`period.${p}`) })),
    { value: 'custom' as Choice, label: t('period.custom') },
  ];
  return (
    <div className={s.periodRow}>
      <FilterChips<Choice>
        label={t('period.label')}
        options={options}
        value={current}
        onChange={(v) => (v === 'custom' ? setOpen(true) : choosePreset(v))}
      />
      <p className={s.periodCaption}>
        <IconCalendar size={16} />
        <span>{t('period.showing', { range: formatPeriod(period, locale) })}</span>
      </p>
      <CustomRangeSheet
        open={open}
        onClose={() => setOpen(false)}
        initial={period}
        onApply={(from, to) => {
          setOpen(false);
          chooseRange(from, to);
        }}
      />
    </div>
  );
}

function CustomRangeSheet({ open, onClose, initial, onApply }: { open: boolean; onClose: () => void; initial: Period; onApply: (from: string, to: string) => void }) {
  const t = useT(programsCopy);
  // Mounted only while open, so each opening starts from the current period.
  return (
    <Sheet open={open} onClose={onClose} title={t('period.customTitle')} description={t('period.customHint')} variant="center" size="s">
      {open && <CustomRangeForm initial={initial} onApply={onApply} />}
    </Sheet>
  );
}

function CustomRangeForm({ initial, onApply }: { initial: Period; onApply: (from: string, to: string) => void }) {
  const t = useT(programsCopy);
  const { zone } = useRegion();
  const [from, setFrom] = useState(initial.fromDate);
  const [to, setTo] = useState(initial.toDate);
  const [error, setError] = useState<string | null>(null);
  const today = localDateOf(new Date(), zone);
  return (
    <form
      className={s.rangeForm}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const problem = validateRange(from, to);
        if (problem) {
          setError(t(`period.errors.${problem}`));
          return;
        }
        onApply(from, to);
      }}
    >
      <div className={s.rangeFields}>
        <Field label={t('period.from')}>
          <Input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} data-autofocus />
        </Field>
        <Field label={t('period.to')}>
          <Input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {error && (
        <Notice tone="danger" live>
          {error}
        </Notice>
      )}
      <Button type="submit" variant="primary" size="l" block>
        {t('period.apply')}
      </Button>
    </form>
  );
}
