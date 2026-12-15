'use client';

// Building blocks shared by the engage screens, so the four sections look and behave the same on a phone:
// filter chips with counts, choice tiles, radio rows, numbered composer steps, a UAE date-time window with quick
// chips, English + optional Arabic text fields, the "not verified yet" note, list rows and problem lines.
import Link from 'next/link';
import { useEffect, useId, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { Field, Input, Notice, SkeletonRows, Textarea, Toggle, cx } from '@liwa/ui';
import { ICON_FLIP_RTL, IconChevronRight } from '@liwa/ui/icons';
import { useBusiness } from '@/core/business';
import { engageCopy } from './copy';
import type { Problem } from './errors';
import s from './shared.module.css';

// ---------------------------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------------------------

export interface ChipOption<V extends string> {
  value: V;
  label: string;
  count?: number;
}

/** Filter chips (≤ 6 states): one row that scrolls inside itself on narrow phones, never the page. */
export function FilterChips<V extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: ReadonlyArray<ChipOption<V>>;
  value: V;
  onChange: (value: V) => void;
  label: string;
}) {
  return (
    <div className={s.chipScroller}>
      <div role="group" aria-label={label} className={s.chips}>
        {options.map((o) => (
          <button key={o.value} type="button" className={s.chip} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
            <span>{o.label}</span>
            {o.count !== undefined && <span className={s.chipCount}>{o.count}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------------------------------------------

export interface TileOption<V extends string> {
  value: V;
  title: string;
  body?: string;
  icon?: ReactNode;
}

/** Large radio tiles (offer kind, post kind): 2 per row on phones, the whole tile is the target. */
export function ChoiceTiles<V extends string>({
  legend,
  options,
  value,
  onChange,
  disabled,
  error,
}: {
  legend: ReactNode;
  options: ReadonlyArray<TileOption<V>>;
  value: V | null;
  onChange: (value: V) => void;
  disabled?: boolean;
  error?: ReactNode;
}) {
  const name = useId();
  return (
    <fieldset className={s.fieldset} disabled={disabled}>
      <legend className={s.legend}>{legend}</legend>
      <div className={s.tiles}>
        {options.map((o) => (
          <label key={o.value} className={s.tile}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className={s.tileInput} />
            {o.icon && (
              <span className={s.tileIcon} aria-hidden="true">
                {o.icon}
              </span>
            )}
            <span className={s.tileTitle}>{o.title}</span>
            {o.body && <span className={s.tileBody}>{o.body}</span>}
          </label>
        ))}
      </div>
      {error && <p className={s.fieldError}>{error}</p>}
    </fieldset>
  );
}

/** Full-width radio rows with an optional line of help each (audience, channel, place). */
export function RadioRows<V extends string>({
  legend,
  options,
  value,
  onChange,
  disabled,
  error,
  hint,
}: {
  legend: ReactNode;
  options: ReadonlyArray<{ value: V; label: string; help?: string }>;
  value: V | null;
  onChange: (value: V) => void;
  disabled?: boolean;
  error?: ReactNode;
  hint?: ReactNode;
}) {
  const name = useId();
  return (
    <fieldset className={s.fieldset} disabled={disabled}>
      <legend className={s.legend}>{legend}</legend>
      <div className={s.radios}>
        {options.map((o) => (
          <label key={o.value} className={s.radio}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className={s.radioText}>
              <span className={s.radioLabel}>{o.label}</span>
              {o.help && <span className={s.radioHelp}>{o.help}</span>}
            </span>
          </label>
        ))}
      </div>
      {hint && <p className={s.hint}>{hint}</p>}
      {error && <p className={s.fieldError}>{error}</p>}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Composer layout
// ---------------------------------------------------------------------------------------------------------------

/** One numbered step of a composer ("1 What kind of offer?"). */
export function StepCard({ n, title, children, id }: { n?: number; title: ReactNode; children: ReactNode; id?: string }) {
  const auto = useId();
  const headingId = `${id ?? auto.replace(/:/g, '')}-h`;
  return (
    <section className={s.step} aria-labelledby={headingId} id={id}>
      <h2 id={headingId} className={s.stepTitle}>
        {n !== undefined && (
          <span className={s.stepNumber} aria-hidden="true">
            {n}
          </span>
        )}
        <span>{title}</span>
      </h2>
      {children}
    </section>
  );
}

export interface WindowChip {
  key: string;
  label: string;
  apply: () => void;
}

/** Start and end in UAE time (`datetime-local`), quick chips above, errors under each field. */
export function WindowFields({
  start,
  end,
  onStart,
  onEnd,
  chips,
  startError,
  endError,
  endOptional,
  hint,
  disabled,
}: {
  start: string;
  end: string;
  onStart: (v: string) => void;
  onEnd: (v: string) => void;
  chips: readonly WindowChip[];
  startError?: string;
  endError?: string;
  endOptional?: boolean;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const t = useT(engageCopy);
  return (
    <div className={s.windowBox}>
      {chips.length > 0 && (
        <div className={s.chipScroller}>
          <div role="group" aria-label={t('window.quick')} className={s.chips}>
            {chips.map((c) => (
              <button key={c.key} type="button" className={s.chip} onClick={c.apply} disabled={disabled}>
                {c.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className={s.grid2}>
        <Field label={t('window.start')} error={startError}>
          <Input type="datetime-local" value={start} onChange={(e) => onStart(e.target.value)} disabled={disabled} dir="ltr" className={s.dateInput} />
        </Field>
        <Field label={t('window.end')} error={endError} optional={endOptional}>
          <Input type="datetime-local" value={end} onChange={(e) => onEnd(e.target.value)} disabled={disabled} dir="ltr" className={s.dateInput} />
        </Field>
      </div>
      <p className={s.hint}>{hint ?? t('window.zoneHint')}</p>
    </div>
  );
}

/** English (required) plus an optional Arabic version behind a switch. `multiline` for post bodies. */
export function BilingualFields({
  labelEn,
  labelAr,
  en,
  ar,
  showAr,
  onEn,
  onAr,
  onShowAr,
  errorEn,
  errorAr,
  max,
  soft,
  multiline,
  optional,
  disabled,
  hintEn,
  extraEn,
  extraAr,
  hideToggle,
}: {
  labelEn: string;
  labelAr: string;
  en: string;
  ar: string;
  showAr: boolean;
  onEn: (v: string) => void;
  onAr: (v: string) => void;
  onShowAr: (v: boolean) => void;
  errorEn?: string;
  errorAr?: string;
  max: number;
  /** Soft limit: a gentle note past it, never a block. */
  soft?: number;
  multiline?: boolean;
  optional?: boolean;
  disabled?: boolean;
  hintEn?: ReactNode;
  /** Extra content under the English field (an AI button, a suggestion). */
  extraEn?: ReactNode;
  /** Extra content under the Arabic field (shown with it). */
  extraAr?: ReactNode;
  /** Another BilingualFields above already holds the "Add Arabic" switch (title + body share one). */
  hideToggle?: boolean;
}) {
  const t = useT(engageCopy);
  const softHint = (v: string) => (soft && v.length > soft ? t('text.soft', { count: v.length }) : undefined);
  const control = (value: string, onChange: (v: string) => void, lang: 'en' | 'ar') =>
    multiline ? (
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={max}
        rows={4}
        disabled={disabled}
        lang={lang}
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        enterKeyHint="enter"
      />
    ) : (
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={max}
        disabled={disabled}
        lang={lang}
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        autoComplete="off"
        enterKeyHint="next"
      />
    );
  return (
    <div className={s.bilingual}>
      <Field label={labelEn} error={errorEn} hint={softHint(en) ?? hintEn} optional={optional}>
        {control(en, onEn, 'en')}
      </Field>
      {extraEn}
      {!hideToggle && (
        <Toggle checked={showAr} onChange={onShowAr} label={t('text.addArabic')} description={t('text.addArabicHint')} disabled={disabled} />
      )}
      {showAr && (
        <Field label={labelAr} error={errorAr} hint={softHint(ar)} optional>
          {control(ar, onAr, 'ar')}
        </Field>
      )}
      {showAr && extraAr}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Status and messages
// ---------------------------------------------------------------------------------------------------------------

/** "You can prepare drafts now…" while the business is not VERIFIED (publishing and sending need it). */
export function NotVerifiedNote() {
  const t = useT(engageCopy);
  const { isVerified, status } = useBusiness();
  if (isVerified || status === 'ARCHIVED') return null;
  return <Notice tone="info">{t('notVerified')}</Notice>;
}

/** A problem sentence with the support reference under it. */
export function ProblemText({ problem, className }: { problem: Problem | null; className?: string }) {
  const tc = useT();
  if (!problem) return null;
  return (
    <div className={cx(s.problem, className)} role="alert">
      <p className={s.problemText}>{problem.text}</p>
      {problem.reference && (
        <p className={s.problemRef}>
          {tc('ui.reference', { id: '' })}
          <bdi dir="ltr">{problem.reference}</bdi>
        </p>
      )}
    </div>
  );
}

/** Skeleton cards while a list loads (announced once). */
export function ListSkeleton({ label, count = 3, height = 120 }: { label: string; count?: number; height?: number }) {
  return (
    <div aria-busy="true">
      <p className="liwa-sr-only" role="status">
        {label}
      </p>
      <SkeletonRows count={count} height={height} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// List rows
// ---------------------------------------------------------------------------------------------------------------

/**
 * One item of an engage list: a full-width tappable head (title, status, lines, chevron) that opens the item, and
 * optional quick actions under it. Without `href` the head is not a link (read-only rows).
 */
export function ItemRow({
  href,
  media,
  title,
  titleLang,
  status,
  lines,
  actions,
  footer,
}: {
  href?: string;
  media?: ReactNode;
  title: ReactNode;
  titleLang?: string;
  status?: ReactNode;
  lines?: ReactNode[];
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  const body = (
    <>
      {media && <span className={s.rowMedia}>{media}</span>}
      <span className={s.rowBody}>
        <span className={s.rowTop}>
          <span className={s.rowTitle} lang={titleLang} dir="auto">
            {title}
          </span>
          {status}
        </span>
        {lines?.filter(Boolean).map((l, i) => (
          <span key={i} className={s.rowLine}>
            {l}
          </span>
        ))}
      </span>
      {href && <IconChevronRight size={20} className={cx(s.rowChevron, ICON_FLIP_RTL)} aria-hidden="true" />}
    </>
  );
  return (
    <li className={s.item}>
      {href ? (
        <Link href={href} className={cx(s.rowHead, s.rowLink)}>
          {body}
        </Link>
      ) : (
        <div className={s.rowHead}>{body}</div>
      )}
      {footer}
      {actions && <div className={s.rowActions}>{actions}</div>}
    </li>
  );
}

export function ItemList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className={s.items} aria-label={label}>
      {children}
    </ul>
  );
}

/** Warn before closing the tab with unsaved changes (in-app links are guarded by the composers themselves). */
export function useBeforeUnload(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
}

export { s as sharedStyles };
