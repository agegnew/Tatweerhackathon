'use client';

// Seven rows, Monday first. Each day is open (one or more times) or closed; a closing time at or before the opening
// time means "closes after midnight". Problems show under the day before anything is sent.
import { useT } from '@liwa/i18n';
import { Badge, Button, IconButton, Switch } from '@liwa/ui';
import { IconMinus, IconPlus } from '@liwa/ui/icons';
import { useCoreT } from '@/core/labels';
import p from '@/core/page.module.css';
import { branchesCopy } from './copy';
import { checkHours, copyDayToAll, isOvernight, type DayHours } from './hours';
import b from './branches.module.css';

export function HoursEditor({ days, onChange, disabled }: { days: DayHours[]; onChange: (days: DayHours[]) => void; disabled?: boolean }) {
  const t = useT(branchesCopy);
  const tc = useCoreT();
  const { byDay, tooMany } = checkHours(days);
  const dayName = (weekday: number) => tc(`weekday.d${weekday}` as 'weekday.d0');

  const setDay = (weekday: number, patch: Partial<DayHours>) => onChange(days.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));

  return (
    <div className={b.hours}>
      <div className={p.actions}>
        <Button type="button" variant="secondary" size="s" disabled={disabled} onClick={() => onChange(copyDayToAll(days, 1))}>
          {t('hoursEditor.copyMonday')}
        </Button>
      </div>
      <ul className={b.days}>
        {days.map((d) => {
          const problem = byDay[d.weekday];
          return (
            <li key={d.weekday} className={b.day} data-invalid={problem ? '' : undefined}>
              <div className={b.dayHead}>
                <span className={b.dayName}>{dayName(d.weekday)}</span>
                <Switch
                  checked={!d.closed}
                  onChange={(open) => setDay(d.weekday, { closed: !open })}
                  label={d.closed ? t('hoursEditor.closed') : t('hoursEditor.open')}
                  aria-label={t('hoursEditor.dayOpenLabel', { day: dayName(d.weekday) })}
                  disabled={disabled}
                />
              </div>
              {!d.closed && (
                <div className={b.ranges}>
                  {d.ranges.map((r, i) => (
                    <div key={i} className={b.range}>
                      <label className={b.time}>
                        <span className={b.timeLabel}>{t('hoursEditor.opens')}</span>
                        <input
                          type="time"
                          className={b.timeInput}
                          value={r.opens}
                          required
                          disabled={disabled}
                          onChange={(e) => setDay(d.weekday, { ranges: d.ranges.map((x, j) => (j === i ? { ...x, opens: e.target.value } : x)) })}
                        />
                      </label>
                      <label className={b.time}>
                        <span className={b.timeLabel}>{t('hoursEditor.closes')}</span>
                        <input
                          type="time"
                          className={b.timeInput}
                          value={r.closes}
                          required
                          disabled={disabled}
                          onChange={(e) => setDay(d.weekday, { ranges: d.ranges.map((x, j) => (j === i ? { ...x, closes: e.target.value } : x)) })}
                        />
                      </label>
                      {isOvernight(r) && <Badge tone="info">{t('hoursEditor.afterMidnight')}</Badge>}
                      {d.ranges.length > 1 && (
                        <IconButton
                          type="button"
                          size="s"
                          label={t('hoursEditor.removeTime')}
                          disabled={disabled}
                          onClick={() => setDay(d.weekday, { ranges: d.ranges.filter((_, j) => j !== i) })}
                        >
                          <IconMinus size={18} />
                        </IconButton>
                      )}
                    </div>
                  ))}
                  <div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="s"
                      iconStart={<IconPlus size={16} />}
                      disabled={disabled}
                      onClick={() => setDay(d.weekday, { ranges: [...d.ranges, { opens: '', closes: '' }] })}
                    >
                      {t('hoursEditor.addTime')}
                    </Button>
                  </div>
                </div>
              )}
              {problem && (
                <p className={`${p.small} ${p.danger}`} role="alert">
                  {problem === 'missing' ? t('hoursEditor.missing') : t('hoursEditor.overlap')}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {tooMany && (
        <p className={`${p.small} ${p.danger}`} role="alert">
          {t('hoursEditor.tooMany')}
        </p>
      )}
    </div>
  );
}
