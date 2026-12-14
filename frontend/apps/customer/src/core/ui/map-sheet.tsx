'use client';

import { useRef, type ReactNode } from 'react';
import s from './sheet.module.css';

/** Collapsed sheet height on phones, as a share of the viewport (see sheet.module.css). */
export const SHEET_PEEK = { ratio: 0.48, max: 460 };
const TABBAR = 72;
const PANEL_WIDTH = 416;

/** Room the sheet or panel takes over the map, so the camera frames what stays visible. */
export function sheetPadding(desktop: boolean, viewportHeight: number) {
  if (desktop) return { top: 92, bottom: 16, left: PANEL_WIDTH + 32, right: 16 };
  const sheet = Math.min(viewportHeight * SHEET_PEEK.ratio, SHEET_PEEK.max);
  return { top: 72, bottom: sheet + TABBAR, left: 0, right: 0 };
}

interface Props {
  label: string;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  children: ReactNode;
  /** Pinned under the scrolling content, such as the main action. */
  footer?: ReactNode;
}

/**
 * Bottom sheet on phones (drag or tap the handle to expand), floating side panel from 900px.
 * The map stays visible behind it in both layouts.
 */
export function MapSheet({ label, expanded, onExpandedChange, children, footer }: Props) {
  const drag = useRef<{ y: number; moved: boolean } | null>(null);

  return (
    <section className={`${s.sheet} ${expanded ? s.expanded : ''}`} aria-label={label}>
      <button
        type="button"
        className={s.handle}
        aria-label={expanded ? 'Show more of the map' : 'Show more of the list'}
        aria-expanded={expanded}
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current && Math.abs(e.clientY - drag.current.y) > 8) drag.current.moved = true;
        }}
        onPointerUp={(e) => {
          const start = drag.current;
          drag.current = null;
          if (!start) return;
          const dy = e.clientY - start.y;
          if (!start.moved) onExpandedChange(!expanded);
          else if (dy < -30) onExpandedChange(true);
          else if (dy > 30) onExpandedChange(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onExpandedChange(!expanded);
          }
        }}
      >
        <span className={s.grip} />
      </button>
      <div className={s.body}>{children}</div>
      {footer && <div className={s.footer}>{footer}</div>}
    </section>
  );
}
