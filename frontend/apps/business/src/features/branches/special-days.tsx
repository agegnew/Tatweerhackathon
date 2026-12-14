'use client';

// Special days for one existing location (biz-core §3.7 step 8): a date (today or later, UAE calendar), closed all
// day or different hours, and an optional reason. POST …/exceptions upserts per date. The API cannot list them yet
// (gap G7), so this shows only what was added on this device, and says so.
import { useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { Button, ErrorState, Field, IconButton, Input, SegmentedControl, toast } from '@liwa/ui';
import { IconMinus, IconPlus } from '@liwa/ui/icons';
import { localDateOf } from '@liwa/utils';
import { useNow } from '@liwa/utils/hooks';
import { api, errorCode, fieldErrorsOf, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { readBiz, writeBiz } from '@/core/storage';
import p from '@/core/page.module.css';
import { branchesCopy } from './copy';
import { checkHours, isOvernight, minutes, type TimeRange } from './hours';
import b from './branches.module.css';

interface Saved {
  localDate: string;
  closed: boolean;
  ranges: TimeRange[];
  reason?: string;
}

export function SpecialDays({ branchId, timezone, disabled }: { branchId: string; timezone: string; disabled?: boolean }) {
  const t = useT(branchesCopy);
  const fmt = useFormat();
  const { businessId } = useBusiness();
  const storageKey = `${businessId}.special.${branchId}`;
  const now = useNow();
  // Before the clock is known (first paint) fall back to an empty minimum; the check on submit uses the real date.
  const today = now === null ? '' : localDateOf(now, timezone);
  const intent = useIntentKey();
  const [saved, setSaved] = useState<Saved[]>(() => {
    try {
      return JSON.parse(readBiz(storageKey) ?? '[]') as Saved[];
    } catch {
      return [];
    }
  });
  const [date, setDate] = useState('');
  const [mode, setMode] = useState<'closed' | 'hours'>('closed');
  const [ranges, setRanges] = useState<TimeRange[]>([{ opens: '10:00', closes: '18:00' }]);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    setFailure(null);
    if (!date || date < today) {
      setProblem(t('special.errors.date'));
      return;
    }
    if (mode === 'hours') {
      const check = checkHours([{ weekday: 0, closed: false, ranges }]);
      if (ranges.length === 0 || check.byDay[0] === 'missing') {
        setProblem(t('special.errors.hours'));
        return;
      }
      if (check.byDay[0] === 'overlap') {
        setProblem(t('special.errors.overlap'));
        return;
      }
    }
    setProblem(null);
    const body = {
      localDate: date,
      closed: mode === 'closed',
      intervals:
        mode === 'closed'
          ? []
          : ranges.map((r) => ({ opensLocal: r.opens, closesLocal: r.closes, closesNextDay: minutes(r.closes) <= minutes(r.opens) })),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    };
    setBusy(true);
    try {
      await api.post(`/businesses/${businessId}/branches/${branchId}/exceptions`, body, { idempotencyKey: intent.keyFor(body) });
      intent.reset();
      const entry: Saved = { localDate: date, closed: body.closed, ranges: mode === 'closed' ? [] : ranges, ...(body.reason ? { reason: body.reason } : {}) };
      const next = [...saved.filter((s) => s.localDate !== date), entry].sort((x, y) => x.localDate.localeCompare(y.localDate));
      setSaved(next);
      writeBiz(storageKey, JSON.stringify(next));
      setDate('');
      setReason('');
      toast.success(t('special.added'));
    } catch (err) {
      const code = errorCode(err);
      const fields = fieldErrorsOf(err);
      if (code === 'DATE_IN_PAST') setProblem(t('special.errors.date'));
      else if (Object.values(fields).some((f) => f.code === 'intervals_required')) setProblem(t('special.errors.hours'));
      else if (Object.values(fields).some((f) => f.code === 'overlapping_interval')) setProblem(t('special.errors.overlap'));
      else setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  // Only today and later: past special days no longer matter.
  const upcoming = today ? saved.filter((s) => s.localDate >= today) : saved;
  const dateLabel = (d: string) => fmt.date(`${d}T12:00:00Z`, 'weekday');

  return (
    <section className={p.stack} aria-labelledby={`special-${branchId}`}>
      <div className={p.stackTight}>
        <h3 id={`special-${branchId}`} className={b.subTitle}>
          {t('special.title')}
        </h3>
        <p className={`${p.muted} ${p.small}`}>{t('special.body')}</p>
      </div>

      <div className={p.grid2}>
        <Field label={t('special.date')}>
          <Input type="date" min={today || undefined} value={date} onChange={(e) => setDate(e.target.value)} disabled={disabled} />
        </Field>
        <Field label={t('special.reason')} optional>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t('special.reasonPlaceholder')} dir="auto" disabled={disabled} />
        </Field>
      </div>
      <SegmentedControl
        label={t('special.title')}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'closed', label: t('special.closedAllDay') },
          { value: 'hours', label: t('special.customHours') },
        ]}
      />
      {mode === 'hours' && (
        <div className={b.ranges}>
          {ranges.map((r, i) => (
            <div key={i} className={b.range}>
              <label className={b.time}>
                <span className={b.timeLabel}>{t('hoursEditor.opens')}</span>
                <input
                  type="time"
                  className={b.timeInput}
                  value={r.opens}
                  disabled={disabled}
                  onChange={(e) => setRanges(ranges.map((x, j) => (j === i ? { ...x, opens: e.target.value } : x)))}
                />
              </label>
              <label className={b.time}>
                <span className={b.timeLabel}>{t('hoursEditor.closes')}</span>
                <input
                  type="time"
                  className={b.timeInput}
                  value={r.closes}
                  disabled={disabled}
                  onChange={(e) => setRanges(ranges.map((x, j) => (j === i ? { ...x, closes: e.target.value } : x)))}
                />
              </label>
              {isOvernight(r) && <span className={`${p.small} ${p.muted}`}>{t('hoursEditor.afterMidnight')}</span>}
              {ranges.length > 1 && (
                <IconButton type="button" size="s" label={t('hoursEditor.removeTime')} onClick={() => setRanges(ranges.filter((_, j) => j !== i))} disabled={disabled}>
                  <IconMinus size={18} />
                </IconButton>
              )}
            </div>
          ))}
          {ranges.length < 10 && (
            <div>
              <Button type="button" variant="ghost" size="s" iconStart={<IconPlus size={16} />} onClick={() => setRanges([...ranges, { opens: '', closes: '' }])} disabled={disabled}>
                {t('hoursEditor.addTime')}
              </Button>
            </div>
          )}
        </div>
      )}
      {problem && (
        <p className={`${p.small} ${p.danger}`} role="alert">
          {problem}
        </p>
      )}
      {failure !== null && <ErrorState error={failure} />}
      <div>
        <Button type="button" variant="secondary" onClick={() => void add()} loading={busy} loadingLabel={t('special.adding')} disabled={disabled}>
          {t('special.add')}
        </Button>
      </div>

      {upcoming.length > 0 && (
        <div className={p.stackTight}>
          <span className={`${p.small} ${p.muted}`}>{t('special.session')}</span>
          <ul className={p.plainList}>
            {upcoming.map((s) => (
              <li key={s.localDate} dir="auto">
                {s.closed
                  ? t('special.closedLine', { date: dateLabel(s.localDate) })
                  : t('special.hoursLine', {
                      date: dateLabel(s.localDate),
                      hours: s.ranges.map((r) => `${fmt.wallTime(r.opens)}–${fmt.wallTime(r.closes)}`).join(', '),
                    })}
                {s.reason ? ` · ${s.reason}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className={`${p.small} ${p.muted}`}>{t('special.earlier')}</p>
    </section>
  );
}
