'use client';

// The Liwa Box on screen: a 3D gift box (back layer, the items, front layer, lid). Chosen items fly in from their card
// and land on the paper filling; when the box is complete the lid drops on. Without motion, items simply appear.
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { useT } from '@liwa/i18n';
import { ART_HEIGHT, BOX_LAYERS, boxArtSrc, SLOTS, STAGE_ASPECT, type BoxArt } from './box-art';
import { boxCopy } from './copy';
import b from './box.module.css';

/** Items look a touch smaller than life so ten fit with a little room. */
const ITEM_SCALE = 1.12;
/** Items sink this far (box units) into the paper filling. */
const SINK = 0.05;

export interface StageItem {
  id: string;
  art: BoxArt | null;
  /** Used when a product has no cutout (a merchant's own product photo). */
  fallback: string;
  slot: number;
  /** In the air: drawn only once it lands. */
  flying: boolean;
  /** Just landed: plays the small bounce once. */
  landed: boolean;
}

/** Where an item lands, in viewport pixels: the middle of its base and its height. */
export interface LandingSpot {
  x: number;
  y: number;
  height: number;
}

export interface BoxStageHandle {
  /** The landing spot for a slot, or null when the box is mostly off screen (the item then flies to the bar). */
  spotFor(slot: number, art: BoxArt | null): LandingSpot | null;
}

function itemHeight(slot: number, art: BoxArt | null) {
  const s = SLOTS[slot];
  return s.unit * (art ? ART_HEIGHT[art] : 0.5) * ITEM_SCALE;
}

interface Props {
  items: StageItem[];
  closed: boolean;
  /** The small box in the sticky shop bar, shown while the big one is off screen. */
  mini?: boolean;
  hidden?: boolean;
  /** Tells whether at least half of this box is on screen. */
  onVisible?: (visible: boolean) => void;
}

export const BoxStage = forwardRef<BoxStageHandle, Props>(function BoxStage({ items, closed, mini = false, hidden = false, onVisible }, ref) {
  const t = useT(boxCopy);
  const el = useRef<HTMLDivElement>(null);
  const visible = useRef(1);

  useEffect(() => {
    const node = el.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([e]) => {
        visible.current = e.intersectionRatio;
        onVisible?.(e.intersectionRatio >= 0.5);
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [onVisible]);

  useImperativeHandle(ref, () => ({
    spotFor(slot, art) {
      const node = el.current;
      if (!node || hidden || visible.current < 0.5 || !SLOTS[slot]) return null;
      const r = node.getBoundingClientRect();
      const s = SLOTS[slot];
      return { x: r.left + s.x * r.width, y: r.top + (s.y + s.unit * SINK) * r.height, height: itemHeight(slot, art) * r.height };
    },
  }));

  const shown = items.filter((i) => SLOTS[i.slot]);
  return (
    <div
      ref={el}
      className={`${b.stage} ${mini ? b.stageMini : ''} ${mini && hidden ? b.stageMiniHidden : ''} ${closed ? b.stageClosed : ''}`}
      style={{ aspectRatio: String(STAGE_ASPECT) }}
      role={mini ? undefined : 'img'}
      aria-hidden={mini || undefined}
      aria-label={mini ? undefined : `${t('stage.label')}: ${shown.length}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- layered art, sized by the stage */}
      <img className={b.stageLayer} src={BOX_LAYERS.back} alt="" draggable={false} />
      {shown.map((i) => {
        const s = SLOTS[i.slot];
        return (
          // eslint-disable-next-line @next/next/no-img-element -- a cutout placed on the box's own grid
          <img
            key={i.id}
            className={`${b.stageItem} ${i.flying ? b.stageItemHidden : ''} ${i.landed ? b.stageItemLand : ''}`}
            src={i.art ? boxArtSrc(i.art) : i.fallback}
            alt=""
            draggable={false}
            style={{
              left: `${s.x * 100}%`,
              top: `${(s.y + s.unit * SINK) * 100}%`,
              height: `${itemHeight(i.slot, i.art) * 100}%`,
              zIndex: (s.row === 'front' ? 20 : 10) + Math.round(s.x * 9),
            }}
          />
        );
      })}
      {/* eslint-disable-next-line @next/next/no-img-element -- layered art, sized by the stage */}
      <img className={`${b.stageLayer} ${b.stageFront}`} src={BOX_LAYERS.front} alt="" draggable={false} />
      {/* eslint-disable-next-line @next/next/no-img-element -- layered art, sized by the stage */}
      <img className={`${b.stageLayer} ${b.stageLid}`} src={BOX_LAYERS.lid} alt="" draggable={false} />
      {!mini && (
      <span className={b.sparkles} aria-hidden="true">
        {Array.from({ length: 8 }, (_, k) => (
          <span key={k} style={{ ['--k' as string]: k }} />
        ))}
      </span>
      )}
      {!mini && shown.length === 0 && <span className={b.stageHint}>{t('stage.empty')}</span>}
      {!mini && closed && <span className={b.stageReady}>{t('stage.ready')}</span>}
    </div>
  );
});

/**
 * Flies a product cutout from its card to where it lands, along an arc, shrinking to its size in the box. The flyer is a
 * fixed image above everything; `done` runs when it lands (or at once without motion).
 */
export type FlightTarget = { spot: LandingSpot } | { bar: DOMRect };

export function flyToBox(from: HTMLImageElement, target: FlightTarget, done: () => void) {
  if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !from.complete || !from.naturalWidth) {
    done();
    return;
  }
  const src = from.getBoundingClientRect();
  const ratio = from.naturalWidth / from.naturalHeight;
  // The cutout is drawn with object-fit: contain inside its card; start from that drawn size.
  const startH = Math.min(src.height, src.width / ratio) * 0.82;
  const w = startH * ratio;
  const sx = src.left + src.width / 2;
  const sy = src.top + src.height / 2 + startH / 2;
  const toBar = 'bar' in target;
  const tx = 'bar' in target ? target.bar.left + target.bar.width / 2 : target.spot.x;
  const ty = 'bar' in target ? target.bar.top + target.bar.height * 0.8 : target.spot.y;
  const endScale = 'bar' in target ? 28 / startH : target.spot.height / startH;
  const mx = (sx + tx) / 2;
  const my = Math.min(sy - startH, ty - startH * endScale) - Math.min(140, Math.abs(sy - ty) * 0.35 + 60);

  const img = document.createElement('img');
  img.src = from.currentSrc || from.src;
  img.alt = '';
  img.setAttribute('aria-hidden', 'true');
  Object.assign(img.style, {
    position: 'fixed',
    left: '0px',
    top: '0px',
    width: `${w}px`,
    height: `${startH}px`,
    pointerEvents: 'none',
    zIndex: '1000',
    transformOrigin: '50% 100%',
    willChange: 'transform, opacity',
    filter: 'drop-shadow(0 14px 18px rgba(20, 21, 23, 0.28))',
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(img);
  const at = (x: number, y: number) => `translate(${x - w / 2}px, ${y - startH}px)`;
  const midScale = 1 + (endScale - 1) * 0.45;
  const anim = img.animate(
    [
      { transform: `${at(sx, sy)} scale(1) rotate(0deg)`, opacity: 1 },
      { transform: `${at(mx, my + startH)} scale(${midScale * 1.06}) rotate(-9deg)`, opacity: 1, offset: 0.45 },
      { transform: `${at(tx, ty)} scale(${endScale}) rotate(0deg)`, opacity: toBar ? 0 : 1 },
    ],
    { duration: 760, easing: 'cubic-bezier(0.45, 0, 0.25, 1)' },
  );
  const finish = () => {
    img.remove();
    done();
  };
  anim.onfinish = finish;
  anim.oncancel = finish;
}
