'use client';

import { useRef, type ReactNode } from 'react';
import { cx } from '../cx';
import { nextIndex } from './roving';
import s from './navigation.module.css';

export interface TabItem<V extends string> {
  value: V;
  label: ReactNode;
  /** Small count after the label (e.g. a CountBadge or "(3)"). */
  badge?: ReactNode;
}

export interface TabsProps<V extends string> {
  /** Shared with each TabPanel's `tabsId`. */
  id: string;
  items: ReadonlyArray<TabItem<V>>;
  value: V;
  onChange: (value: V) => void;
  /** Accessible name of the tab list. */
  label: string;
  className?: string;
}

const tabId = (id: string, value: string) => `${id}-tab-${value}`;
const panelId = (id: string, value: string) => `${id}-panel-${value}`;

/** Underlined tab strip that switches panels on the same page (role="tablist"; arrows move and select). */
export function Tabs<V extends string>({ id, items, value, onChange, label, className }: TabsProps<V>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Math.max(
    0,
    items.findIndex((t) => t.value === value),
  );
  return (
    <div className={cx(s.tabsScroll, className)}>
      <div role="tablist" aria-label={label} className={s.tabs}>
        {items.map((item, i) => {
          const active = item.value === value;
          return (
            <button
              key={item.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={tabId(id, item.value)}
              aria-controls={panelId(id, item.value)}
              aria-selected={active}
              tabIndex={i === selected ? 0 : -1}
              className={s.tab}
              onClick={() => onChange(item.value)}
              onKeyDown={(e) => {
                const next = nextIndex(e, i, items.length);
                if (next === null) return;
                e.preventDefault();
                refs.current[next]?.focus();
                onChange(items[next].value);
              }}
            >
              <span>{item.label}</span>
              {item.badge}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface TabPanelProps {
  tabsId: string;
  value: string;
  /** True for the panel of the selected tab. */
  active: boolean;
  children: ReactNode;
  className?: string;
}

/** Content for one tab. Inactive panels are not rendered. */
export function TabPanel({ tabsId, value, active, children, className }: TabPanelProps) {
  if (!active) return null;
  return (
    <div role="tabpanel" id={panelId(tabsId, value)} aria-labelledby={tabId(tabsId, value)} tabIndex={0} className={cx(s.tabPanel, className)}>
      {children}
    </div>
  );
}
