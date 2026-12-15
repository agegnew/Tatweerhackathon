'use client';

// Daily sales (admin-programs §2.1 "DAILY TREND"): recorded net per day (green) beside simulated net (gray), two
// separate columns per day so simulated money is never stacked onto real sales. Emphasis form: the accent hue for the
// series that matters, the de-emphasis gray for context (palette validated: CVD ΔE 15.7, contrast ≥ 3:1 on --surface).
// Marks: columns ≤ 24px with 4px rounded data-ends, square at the baseline, 2px gap; hairline solid grid. Hover or
// arrow keys show one tooltip with both series; the table view carries every value without hovering. The plot scrolls
// sideways inside its card only (long periods), never the page. Time runs left to right in both languages.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { RegionalImpactDay } from '@liwa/api-client';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { SegmentedControl } from '@liwa/ui';
import { LOCALE_TAGS, formatNumber } from '@liwa/utils';
import { impactCopy } from './copy';
import s from './impact.module.css';

const PLOT_H = 184;
const TOP = 24; // room for the peak label
const AXIS_BAND = 30; // x-axis labels (inside the container height, so the card never scrolls vertically)
const MIN_GROUP = 16; // px per day before the plot starts to scroll
const PAIR_GAP = 2; // surface gap between the two columns of a day
const X_LABEL_HALF = 26; // about half the width of a day label ("16 Nov", "16 نوفمبر")

type View = 'chart' | 'table';

/** Clean axis steps (1, 2, 2.5, 5 × 10ⁿ) for a maximum in whole AED. */
function niceTicks(maxValue: number): number[] {
  if (!(maxValue > 0)) return [0, 1];
  const raw = maxValue / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((c) => c >= raw) ?? 10 * pow;
  const top = Math.ceil(maxValue / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

/** Column with a 4px rounded top and a square foot on the baseline. */
function columnPath(x: number, w: number, yTop: number, base: number): string {
  const h = base - yTop;
  if (h <= 0 || w <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${base}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${base}Z`;
}

export function TrendChart({ days }: { days: RegionalImpactDay[] }) {
  const t = useT(impactCopy);
  const [view, setView] = useState<View>('chart');
  const hasAny = days.some((d) => d.recordedOrders > 0 || d.simulatedOrders > 0);
  return (
    <section className={s.chartCard} aria-labelledby="impact-trend">
      <div className={s.chartHead}>
        <div className={s.chartTitles}>
          <h3 id="impact-trend" className={s.cardTitle}>
            {t('chart.title')}
          </h3>
          <p className={s.cardSub}>{t('chart.subtitle')}</p>
        </div>
        {hasAny && (
          <SegmentedControl<View>
            label={t('chart.view')}
            block={false}
            value={view}
            onChange={setView}
            options={[
              { value: 'chart', label: t('chart.asChart') },
              { value: 'table', label: t('chart.asTable') },
            ]}
          />
        )}
      </div>
      {!hasAny ? (
        <p className={s.chartEmpty}>{t('chart.empty')}</p>
      ) : (
        <>
          <ul className={s.legend}>
            <li>
              <span className={`${s.swatch} ${s.swatchRecorded}`} aria-hidden="true" />
              {t('chart.recorded')}
            </li>
            <li>
              <span className={`${s.swatch} ${s.swatchSimulated}`} aria-hidden="true" />
              {t('chart.simulated')}
            </li>
          </ul>
          {view === 'chart' ? <Plot days={days} /> : <DayTable days={days} />}
        </>
      )}
    </section>
  );
}

function useDayLabel() {
  const { locale } = useLocale();
  return useMemo(() => {
    const short = new Intl.DateTimeFormat(LOCALE_TAGS[locale].date, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const long = new Intl.DateTimeFormat(LOCALE_TAGS[locale].date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const at = (date: string) => Date.parse(`${date}T12:00:00Z`);
    return { short: (date: string) => short.format(at(date)), long: (date: string) => long.format(at(date)) };
  }, [locale]);
}

function Plot({ days }: { days: RegionalImpactDay[] }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const label = useDayLabel();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const hatchId = `sim-hatch-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(Math.floor(entries[0]?.contentRect.width ?? 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = days.length;
  const plotW = Math.max(width, n * MIN_GROUP);
  const groupW = n > 0 ? plotW / n : 0;
  const barW = Math.max(2, Math.min(24, Math.floor((groupW * 0.72 - PAIR_GAP) / 2)));
  const pairW = barW * 2 + PAIR_GAP;
  const base = TOP + PLOT_H;

  const maxMinor = days.reduce((m, d) => Math.max(m, d.recordedNetMinor, d.simulatedNetMinor), 0);
  const ticks = niceTicks(maxMinor / 100);
  const yMaxMinor = (ticks[ticks.length - 1] || 1) * 100;
  const y = (minor: number) => base - (Math.max(0, minor) / yMaxMinor) * PLOT_H;

  const peak = days.reduce((best, d, i) => (d.recordedNetMinor > 0 && (best < 0 || d.recordedNetMinor > days[best].recordedNetMinor) ? i : best), -1);
  const every = Math.max(1, Math.ceil(56 / Math.max(groupW, 1)));
  const tickText = (v: number) => formatNumber(v, locale, v >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: 0 });

  function move(next: number) {
    const i = Math.max(0, Math.min(n - 1, next));
    setActive(i);
    const el = scrollRef.current;
    if (el) {
      const center = i * groupW + groupW / 2;
      if (center < el.scrollLeft + 24 || center > el.scrollLeft + el.clientWidth - 24) el.scrollLeft = center - el.clientWidth / 2;
    }
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const current = active ?? (peak >= 0 ? peak : n - 1);
    if (e.key === 'ArrowRight') move(current + 1);
    else if (e.key === 'ArrowLeft') move(current - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(n - 1);
    else if (e.key === 'Escape') setActive(null);
    else return;
    e.preventDefault();
    setKeyboard(true);
  }

  const a = active !== null ? days[active] : null;
  const readout = a
    ? `${label.long(a.date)}: ${t('chart.recorded')} ${f.money(a.recordedNetMinor)}, ${t('chart.orders', { count: a.recordedOrders })}; ${t('chart.simulated')} ${f.money(a.simulatedNetMinor)}, ${t('chart.orders', { count: a.simulatedOrders })}.`
    : '';
  const tipLeft = a && active !== null ? Math.min(Math.max(active * groupW + groupW / 2, 90), Math.max(plotW - 90, 90)) : 0;

  return (
    <div className={s.plotFrame} dir="ltr">
      <div className={s.yAxis} style={{ height: base + AXIS_BAND }} aria-hidden="true">
        <span className={s.yUnit}>{t('chart.axis')}</span>
        {ticks.map((v) => (
          <span key={v} className={s.yTick} style={{ top: y(v * 100) - 8 }}>
            {tickText(v)}
          </span>
        ))}
      </div>
      <div
        ref={scrollRef}
        className={s.plotScroll}
        tabIndex={0}
        role="group"
        aria-label={t('chart.label')}
        onKeyDown={onKey}
        onFocus={() => {
          setKeyboard(true);
          if (active === null) setActive(peak >= 0 ? peak : n - 1);
        }}
        onBlur={() => {
          setKeyboard(false);
          setActive(null);
        }}
      >
        <div className={s.plotInner} style={{ width: plotW, height: base + AXIS_BAND }}>
          <svg
            width={plotW}
            height={base + AXIS_BAND}
            className={s.plotSvg}
            aria-hidden="true"
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const i = Math.floor((e.clientX - rect.left) / groupW);
              if (i >= 0 && i < n) setActive(i);
            }}
            onPointerLeave={() => {
              if (!keyboard) setActive(null);
            }}
          >
            <defs>
              <pattern id={hatchId} width={5} height={5} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width={5} height={5} className={s.hatchBase} />
                <rect width={1.6} height={5} className={s.hatchLine} />
              </pattern>
            </defs>
            {ticks.map((v) => (
              <line key={v} x1={0} x2={plotW} y1={y(v * 100) + 0.5} y2={y(v * 100) + 0.5} className={v === 0 ? s.baseline : s.gridLine} />
            ))}
            {active !== null && <rect x={active * groupW} y={TOP - 8} width={groupW} height={PLOT_H + 8} className={s.activeBand} rx={6} />}
            {days.map((d, i) => {
              const x0 = i * groupW + (groupW - pairW) / 2;
              return (
                <g key={d.date}>
                  <path d={columnPath(x0, barW, y(d.recordedNetMinor), base)} className={s.barRecorded} />
                  <path d={columnPath(x0 + barW + PAIR_GAP, barW, y(d.simulatedNetMinor), base)} className={s.barSimulated} fill={`url(#${hatchId})`} />
                </g>
              );
            })}
            {peak >= 0 && (
              <text
                x={Math.min(Math.max(peak * groupW + (groupW - pairW) / 2 + barW / 2, 40), plotW - 40)}
                y={y(days[peak].recordedNetMinor) - 7}
                textAnchor="middle"
                className={s.peakLabel}
              >
                {f.money(days[peak].recordedNetMinor)}
              </text>
            )}
            {days.map((d, i) => {
              if (i % every !== 0) return null;
              // A label centred on a narrow edge column ran past the plot and lost its first digit ("16 Nov" read
              // "6 Nov"): edge labels are pinned inside the plot instead.
              const center = i * groupW + groupW / 2;
              const edge = center < X_LABEL_HALF ? 'start' : center > plotW - X_LABEL_HALF ? 'end' : 'middle';
              const x = edge === 'start' ? 0 : edge === 'end' ? plotW : center;
              return (
                <text key={d.date} x={x} y={base + 19} textAnchor={edge} className={s.xLabel}>
                  {label.short(d.date)}
                </text>
              );
            })}
          </svg>
          {a && (
            <div className={s.tooltip} style={{ left: tipLeft }} role="presentation">
              <p className={s.tipDate}>{label.long(a.date)}</p>
              <p className={s.tipRow}>
                <span className={`${s.tipKey} ${s.swatchRecorded}`} aria-hidden="true" />
                <strong>{f.money(a.recordedNetMinor)}</strong>
                <span className={s.tipName}>
                  {t('chart.recorded')} · {t('chart.orders', { count: a.recordedOrders })}
                </span>
              </p>
              <p className={s.tipRow}>
                <span className={`${s.tipKey} ${s.swatchSimulated}`} aria-hidden="true" />
                <strong>{f.money(a.simulatedNetMinor)}</strong>
                <span className={s.tipName}>
                  {t('chart.simulated')} · {t('chart.orders', { count: a.simulatedOrders })}
                </span>
              </p>
            </div>
          )}
        </div>
      </div>
      <p className={s.srOnly} aria-live="polite">
        {keyboard ? readout : ''}
      </p>
    </div>
  );
}

function DayTable({ days }: { days: RegionalImpactDay[] }) {
  const t = useT(impactCopy);
  const f = useFormat();
  const label = useDayLabel();
  const rows = days.filter((d) => d.recordedOrders > 0 || d.simulatedOrders > 0);
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <caption className={s.tableCaption}>{t('chart.onlyActive')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('chart.day')}</th>
            <th scope="col">{t('chart.recordedNet')}</th>
            <th scope="col">{t('chart.simulatedNet')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.date}>
              <th scope="row">{label.long(d.date)}</th>
              <td>
                <bdi>{f.money(d.recordedNetMinor)}</bdi>
                <span className={s.cellSub}>{t('chart.orders', { count: d.recordedOrders })}</span>
              </td>
              <td>
                <bdi>{f.money(d.simulatedNetMinor)}</bdi>
                <span className={s.cellSub}>{t('chart.orders', { count: d.simulatedOrders })}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
