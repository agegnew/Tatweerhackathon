'use client';

import type { ReactNode } from 'react';
import { cx } from '../cx';
import { SkeletonRows } from '../feedback/skeleton';
import s from './data.module.css';

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** Right-aligned in LTR (end-aligned), tabular digits. */
  numeric?: boolean;
  /** CSS width of the column on desktop ("30%", "8rem"). */
  width?: string;
  /** Hide the header text (e.g. the action column); keep it for screen readers. */
  headerHidden?: boolean;
}

export interface DataTableProps<T> {
  columns: ReadonlyArray<Column<T>>;
  rows: readonly T[] | undefined;
  rowKey: (row: T) => string;
  /** Screen-reader caption ("Orders"). */
  caption: string;
  /**
   * Phone/tablet card for one row (below 1024px). Default: first column as the title, the others as label/value pairs.
   * Never needs horizontal scrolling; keep the primary action visible in the card.
   */
  renderCard?: (row: T) => ReactNode;
  loading?: boolean;
  /** Shown when rows is an empty array (an EmptyState). */
  empty?: ReactNode;
  /** Mouse convenience on desktop rows; the first cell should still hold a real link for keyboard users. */
  onRowClick?: (row: T) => void;
  /** Highlights the selected row (split views). */
  selectedKey?: string;
  className?: string;
}

/**
 * From 1024px a semantic table (sticky header, 56px rows, numeric columns end-aligned, last column for the action);
 * below, a list of cards. Both are rendered and switched by CSS, so there is no layout jump on hydration.
 */
export function DataTable<T>({ columns, rows, rowKey, caption, renderCard, loading, empty, onRowClick, selectedKey, className }: DataTableProps<T>) {
  if (loading && !rows) {
    return (
      <div className={className} aria-busy="true">
        <SkeletonRows count={5} height={56} />
      </div>
    );
  }
  if (!rows || rows.length === 0) return <>{empty ?? null}</>;
  return (
    <div className={cx(s.dataTable, className)}>
      <table className={s.table}>
        <caption className={s.srOnly}>{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx(c.numeric && s.numeric)} style={c.width ? { width: c.width } : undefined}>
                {c.headerHidden ? <span className={s.srOnly}>{c.header}</span> : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row);
            return (
              <tr
                key={key}
                className={cx(onRowClick && s.clickable, selectedKey === key && s.selected)}
                aria-selected={selectedKey === undefined ? undefined : selectedKey === key}
                onClick={
                  onRowClick
                    ? (e) => {
                        // Let real links and buttons inside the row do their own thing.
                        if ((e.target as HTMLElement).closest('a, button, input, select, textarea, label')) return;
                        onRowClick(row);
                      }
                    : undefined
                }
              >
                {columns.map((c) => (
                  <td key={c.key} className={cx(c.numeric && s.numeric)}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <ul className={s.cards} aria-label={caption}>
        {rows.map((row) => (
          <li key={rowKey(row)} className={cx(!renderCard && s.defaultCard, selectedKey === rowKey(row) && s.selected)}>
            {renderCard ? (
              renderCard(row)
            ) : (
              <>
                <div className={s.cardTitle}>{columns[0]?.render(row)}</div>
                <dl className={s.cardMeta}>
                  {columns.slice(1).map((c) =>
                    c.headerHidden ? (
                      <div key={c.key} className={s.cardAction}>
                        <dt className={s.srOnly}>{c.header}</dt>
                        <dd>{c.render(row)}</dd>
                      </div>
                    ) : (
                      <div key={c.key} className={s.cardPair}>
                        <dt>{c.header}</dt>
                        <dd className={cx(c.numeric && s.tabular)}>{c.render(row)}</dd>
                      </div>
                    ),
                  )}
                </dl>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Alias used by platform-fe. */
export const DataList = DataTable;
