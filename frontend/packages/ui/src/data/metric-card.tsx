'use client';

import { useId, useState, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { uiCopy } from '../copy';
import { cx } from '../cx';
import { Skeleton } from '../feedback/skeleton';
import { IconInfo } from '../icons';
import s from './data.module.css';

export interface MetricCardProps {
  label: ReactNode;
  /** The number (use <MoneyText/> for money). */
  value: ReactNode;
  /** "of 9 orders", "this month". */
  sub?: ReactNode;
  /** What the metric counts: shown on tap (a disclosure, not a hover tooltip: phones have no hover). */
  definition?: ReactNode;
  /** Bottom badge, e.g. <StatusChip family="Assurance" value="SIMULATED" size="s" />. Never sum simulated with real. */
  badge?: ReactNode;
  loading?: boolean;
  className?: string;
}

/** Dashboard tile. Put several in a MetricGrid. */
export function MetricCard({ label, value, sub, definition, badge, loading, className }: MetricCardProps) {
  const t = useT(uiCopy);
  const [open, setOpen] = useState(false);
  const defId = `${useId().replace(/:/g, '')}-def`;
  return (
    <section className={cx(s.metric, className)} aria-busy={loading || undefined}>
      <div className={s.metricHead}>
        <h3 className={s.metricLabel}>{label}</h3>
        {definition && (
          <button
            type="button"
            className={s.metricInfo}
            aria-expanded={open}
            aria-controls={defId}
            aria-label={open ? t('hideDefinition') : t('showDefinition')}
            onClick={() => setOpen((v) => !v)}
          >
            <IconInfo size={18} />
          </button>
        )}
      </div>
      {loading ? <Skeleton height={34} width="60%" radius={10} /> : <p className={s.metricValue}>{value}</p>}
      {sub && !loading && <p className={s.metricSub}>{sub}</p>}
      {definition && open && (
        <p id={defId} className={s.metricDef}>
          {definition}
        </p>
      )}
      {badge && <div className={s.metricBadge}>{badge}</div>}
    </section>
  );
}

/** Responsive grid of MetricCards (2 columns on phones, auto-fill 220px+ wider). */
export function MetricGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx(s.metricGrid, className)}>{children}</div>;
}
