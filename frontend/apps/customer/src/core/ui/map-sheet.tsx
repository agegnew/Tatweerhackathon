'use client';

import { useRef, useState, type ReactNode } from 'react';
import s from './sheet.module.css';

/** Collapsed sheet height on phones, as a share of the viewport (see sheet.module.css). */
export const SHEET_PEEK = { ratio: 0.48, max: 460 };
const TABBAR = 72;
const PANEL_WIDTH = 416;
/** Height of the lowered sheet on phones: the grip and the first line of the content (see .lowered). */
const LOWERED = 92;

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
  /**
   * Phones only: the sheet can be lowered to a thin strip so the whole map shows. Drag it down (or move the map) to
   * lower it; tap or drag the strip to bring it back. Leave out for a two-position sheet.
   */
  lowered?: boolean;
  onLoweredChange?: (lowered: boolean) => void;
  children: ReactNode;
  /** Pinned under the scrolling content, such as the main action. */
  footer?: ReactNode;
}

type Snap = 'lowered' | 'peek' | 'expanded';

/**
 * Bottom sheet on phones (drag the top edge, or tap it), floating side panel from 900px.
 * The map stays visible behind it in both layouts.
 */
export function MapSheet({ label, expanded, onExpandedChange, lowered = false, onLoweredChange, children, footer }: Props) {
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; t: number; h: number; moved: boolean } | null>(null);
  const [dragH, setDragH] = useState<number | null>(null);
  const canLower = onLoweredChange !== undefined;
  const snap: Snap = expanded ? 'expanded' : canLower && lowered ? 'lowered' : 'peek';

  const go = (next: Snap) => {
    if (next === 'lowered' && !canLower) next = 'peek';
    onLoweredChange?.(next === 'lowered');
    onExpandedChange(next === 'expanded');
  };

  /** Heights of the three positions right now, in px (the expanded one depends on the screen). */
  const heights = () => {
    const vh = window.innerHeight;
    const peek = Math.min(vh * SHEET_PEEK.ratio, SHEET_PEEK.max);
    const full = vh - TABBAR - 56;
    return { lowered: canLower ? LOWERED : peek, peek, expanded: Math.max(peek, full) };
  };

  return (
    <section
      ref={ref}
      className={`${s.sheet} ${snap === 'expanded' ? s.expanded : ''} ${snap === 'lowered' ? s.lowered : ''} ${dragH !== null ? s.dragging : ''}`}
      style={dragH !== null ? { height: dragH } : undefined}
      aria-label={label}
    >
      <button
        type="button"
        className={s.handle}
        aria-label={snap === 'lowered' ? 'Show the list' : snap === 'expanded' ? 'Show more of the map' : 'Show more of the list'}
        aria-expanded={snap !== 'lowered'}
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, t: performance.now(), h: ref.current?.getBoundingClientRect().height ?? 0, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dy = e.clientY - d.y;
          if (!d.moved && Math.abs(dy) > 6) d.moved = true;
          if (!d.moved) return;
          const h = heights();
          // The sheet follows the finger, with a little resistance past the ends.
          const raw = d.h - dy;
          const min = h.lowered;
          const max = h.expanded;
          setDragH(raw < min ? min - (min - raw) * 0.25 : raw > max ? max + (raw - max) * 0.25 : raw);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          setDragH(null);
          if (!d) return;
          if (!d.moved) {
            // A tap: up one step from the strip or the middle, back to the middle from the top.
            go(snap === 'lowered' ? 'peek' : snap === 'peek' ? 'expanded' : 'peek');
            return;
          }
          const dy = e.clientY - d.y;
          const velocity = dy / Math.max(1, performance.now() - d.t); // px per ms, + is down
          const h = heights();
          const now = d.h - dy;
          if (velocity > 0.6) go(snap === 'expanded' ? 'peek' : 'lowered');
          else if (velocity < -0.6) go(snap === 'lowered' ? 'peek' : 'expanded');
          else {
            const options: [Snap, number][] = [
              ['lowered', h.lowered],
              ['peek', h.peek],
              ['expanded', h.expanded],
            ];
            options.sort((a, b) => Math.abs(a[1] - now) - Math.abs(b[1] - now));
            go(options[0][0]);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragH(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            go(snap === 'lowered' ? 'peek' : snap === 'peek' ? 'expanded' : 'peek');
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            go(snap === 'expanded' ? 'peek' : 'lowered');
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            go(snap === 'lowered' ? 'peek' : 'expanded');
          }
        }}
      >
        <span className={s.grip} />
      </button>
      <div
        className={s.body}
        // While lowered, the strip is one big "bring the list back" target.
        onClickCapture={
          snap === 'lowered'
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                go('peek');
              }
            : undefined
        }
      >
        {children}
      </div>
      {footer && <div className={s.footer}>{footer}</div>}
    </section>
  );
}
