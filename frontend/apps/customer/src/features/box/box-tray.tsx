'use client';

// The Liwa Box seen from above, like a bakery's "build your box": an open green box with ten compartments. A chosen
// item drops into the next free compartment, and tapping it there takes it out. When the box is complete the lid comes
// down; "Box ready" lifts it again for a look. Art and compartments come from one Blender camera
// (liwa-build-notes/box3d/liwa_box_top.py), so every item sits in its own compartment at any size.
import { useLocale, useT } from '@liwa/i18n';
import { IconCheck } from '@/core/ui/icons';
import top from './box-top.json';
import { boxCopy } from './copy';
import b from './box.module.css';

/** A slight turn per compartment, so the box looks packed by hand. */
const TURN = [-7, 5, -3, 8, -5, 3, -8, 6, -2, 7];

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const TRAY_SLOTS: Rect[] = top.slots;
const COLS = 5;

/** Compartments fill in reading order: left to right in English, right to left in Arabic. */
function rectOf(slot: number, rtl: boolean): Rect | undefined {
  if (!rtl) return TRAY_SLOTS[slot];
  const row = Math.floor(slot / COLS);
  return TRAY_SLOTS[row * COLS + (COLS - 1 - (slot % COLS))];
}
export const TRAY_ASPECT: number = top.aspect;

export interface TrayItem {
  /** One unit of a product: `${campaignProductId}#${n}`. */
  key: string;
  slot: number;
  src: string;
  /** A square photo (a merchant's own product) instead of a cutout. */
  tile: boolean;
  name: string;
  /** Seconds to wait before dropping in ("Fill for me" drops them one after another). */
  delay?: number;
  leaving?: boolean;
}

interface Props {
  items: TrayItem[];
  /** How many compartments this box uses (the box's item count, at most ten). */
  capacity: number;
  /** All chosen and valid: the lid comes down. */
  closed: boolean;
  /** The visitor lifted the lid to look inside. */
  lidUp: boolean;
  locked: boolean;
  onRemove: (key: string) => void;
  onLid: () => void;
}

export function BoxTray({ items, capacity, closed, lidUp, locked, onRemove, onLid }: Props) {
  const t = useT(boxCopy);
  const { locale } = useLocale();
  const rtl = locale === 'ar';
  const bySlot = new Map(items.filter((i) => !i.leaving).map((i) => [i.slot, i]));
  const used = Math.min(capacity, TRAY_SLOTS.length);
  let next = -1;
  for (let s = 0; s < used; s++) {
    if (!bySlot.has(s)) {
      next = s;
      break;
    }
  }
  const lidOn = closed && !lidUp;
  return (
    <div className={`${b.tray} ${lidOn ? b.trayClosed : ''}`} style={{ aspectRatio: String(TRAY_ASPECT) }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the box art, sized by the tray */}
      <img className={b.trayImg} src="/box/top-open.webp" alt="" draggable={false} />
      {TRAY_SLOTS.map((_, s) => {
        const item = bySlot.get(s);
        const r = rectOf(s, rtl);
        if (s >= used || !r) return null;
        return (
          <button
            key={s}
            type="button"
            className={`${b.slot} ${item ? b.slotFull : ''} ${s === next && !closed ? b.slotNext : ''}`}
            style={{ left: `${r.x0 * 100}%`, top: `${r.y0 * 100}%`, width: `${(r.x1 - r.x0) * 100}%`, height: `${(r.y1 - r.y0) * 100}%` }}
            disabled={!item || locked || lidOn}
            tabIndex={lidOn ? -1 : undefined}
            aria-label={item ? t('tray.slotItem', { n: s + 1, name: item.name }) : t('tray.slotEmpty', { n: s + 1 })}
            onClick={() => item && onRemove(item.key)}
          >
            <span className={b.slotRing} aria-hidden="true" />
          </button>
        );
      })}
      {items.map((i) => {
        const r = rectOf(i.slot, rtl);
        if (!r) return null;
        return (
          <span
            key={i.leaving ? `${i.key}~out` : i.key}
            className={`${b.trayItem} ${i.leaving ? b.trayItemOut : b.trayItemIn}`}
            aria-hidden="true"
            style={{
              left: `${((r.x0 + r.x1) / 2) * 100}%`,
              top: `${((r.y0 + r.y1) / 2) * 100}%`,
              width: `${(r.x1 - r.x0) * 88}%`,
              height: `${(r.y1 - r.y0) * 88}%`,
              ['--r' as string]: `${TURN[i.slot % TURN.length] * (i.tile ? 0.4 : 1)}deg`,
              ['--dd' as string]: `${i.delay ?? 0}s`,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a product cutout in its compartment */}
            <img className={i.tile ? b.trayTile : b.trayCut} src={i.src} alt="" draggable={false} />
          </span>
        );
      })}
      <button
        type="button"
        className={`${b.trayLid} ${lidOn ? b.trayLidOn : ''}`}
        tabIndex={lidOn ? undefined : -1}
        aria-hidden={!lidOn || undefined}
        aria-label={t('tray.peek')}
        onClick={onLid}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- the lid, drawn by the same camera as the box */}
        <img src="/box/top-lid.webp" alt="" draggable={false} />
      </button>
      {lidOn &&
        Array.from({ length: 8 }, (_, k) => <span key={`s${k}`} className={b.spark} style={{ ['--k' as string]: k }} aria-hidden="true" />)}
      {lidOn && (
        <span className={b.trayReady} role="status">
          <IconCheck size={16} />
          {t('tray.ready')}
        </span>
      )}
      {closed && !lidOn && (
        <button type="button" className={`${b.trayReady} ${b.trayReadyUp}`} onClick={onLid}>
          {t('tray.close')}
        </button>
      )}
    </div>
  );
}
