// The round ink stamp of a shop, drawn on a canvas: the same drawing lands during the story and sits on the picture
// people share. Drawn by us on purpose, because most shop photos need a credit and one may not be changed at all.

type Motif = 'palm' | 'cup' | 'weave' | 'dunes' | 'pot';

// On a 24px grid, like the app's icons.
const MOTIFS: Record<Motif, string> = {
  palm: 'M12 21c.4-4.5.3-8-.2-11.5M11.8 9.5C9.5 6.5 6.2 6.8 4 9.8M11.8 9.5c2.3-3 5.6-2.7 7.8.3M11.8 9.5C11 6 8.5 4.2 5.5 4.8M11.8 9.5c.8-3.5 3.3-5.3 6.3-4.7M8 21h8',
  cup: 'M6 10h10.5v3.5a5.25 5.25 0 0 1-10.5 0zM16.5 11H18a2 2 0 0 1 0 4h-1.7M5 21.5h12.5M9.5 7c0-1.3 1.2-1.3 1.2-2.7M13 7c0-1.3 1.2-1.3 1.2-2.7',
  weave: 'M12 3l9 9-9 9-9-9zM12 7.5l4.5 4.5-4.5 4.5L7.5 12zM3 4l3 3M21 4l-3 3M3 20l3-3M21 20l-3-3',
  dunes: 'M2 19c5-.5 7.5-10 12-10 3 0 2.5 4.5 8 10zM14 9c-1.5 4-1 7-3.5 10M6.5 8.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4',
  pot: 'M9 4h6M9.8 4c0 2.5-4.3 4-4.3 9 0 4 2.5 7 6.5 7s6.5-3 6.5-7c0-5-4.3-6.5-4.3-9M6 11.5h12M6 15h12',
};

const BY_CATEGORY: Record<string, Motif> = {
  DATES_AND_HONEY: 'palm',
  COFFEE_ROASTERY: 'cup',
  HOME_FOOD_AND_SWEETS: 'cup',
  CRAFTS_AND_WEAVING: 'weave',
  HERITAGE_POTTERY_AND_PRINTS: 'pot',
  EXPERIENCES_AND_TOURS: 'dunes',
};

const INKS = ['#8f2f1d', '#1f5d46', '#24456e', '#7b3f0c', '#5c2a50'];
const PAPER = '#fff6e8';

export interface Seal {
  name: string;
  /** The small line under the name. */
  under: string;
  category?: string;
}

export interface SealPlace {
  x: number;
  y: number;
  /** Outer radius. */
  r: number;
  /** Turn in degrees, like a stamp set down by hand. */
  tilt: number;
  /** Which of the inks. */
  ink: number;
}

/** Splits a name over at most three lines that fit `width`, or null when it does not fit at this size. */
function wrap(ctx: CanvasRenderingContext2D, name: string, width: number): string[] | null {
  const lines: string[] = [];
  for (const word of name.split(/\s+/)) {
    const longer = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && ctx.measureText(longer).width <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines.length <= 3 && lines.every((line) => ctx.measureText(line).width <= width) ? lines : null;
}

/** `font` is a CSS font family; its 600 weight must be loaded before this runs. */
export function drawSeal(ctx: CanvasRenderingContext2D, seal: Seal, place: SealPlace, font: string): void {
  const { x, y, r } = place;
  const ink = INKS[place.ink % INKS.length];
  const ring = (radius: number, width: number) => {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.lineWidth = width;
    ctx.stroke();
  };
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((place.tilt * Math.PI) / 180);

  ctx.save();
  ctx.shadowColor = 'rgba(43, 22, 6, 0.4)';
  ctx.shadowBlur = r * 0.22;
  ctx.shadowOffsetY = r * 0.08;
  ctx.fillStyle = PAPER;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ring(r * 0.94, r * 0.05);
  ring(r * 0.85, r * 0.016);

  ctx.save();
  const size = r * 0.5;
  ctx.translate(-size / 2, -r * 0.71);
  ctx.scale(size / 24, size / 24);
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(MOTIFS[BY_CATEGORY[seal.category ?? ''] ?? 'dunes']));
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let text = r * 0.25;
  let lines: string[] | null = null;
  while (!lines && text > r * 0.1) {
    ctx.font = `600 ${text}px ${font}`;
    lines = wrap(ctx, seal.name, r * 1.46);
    // Between the drawing and the small line there is room for two lines at full size, or three smaller ones.
    if (lines && lines.length * text * 1.12 > r * 0.6) lines = null;
    if (!lines) text *= 0.94;
  }
  const height = text * 1.12;
  const shown = lines ?? [seal.name];
  shown.forEach((line, i) => ctx.fillText(line, 0, r * 0.16 + (i - (shown.length - 1) / 2) * height));
  ctx.font = `600 ${r * 0.13}px ${font}`;
  ctx.fillText(seal.under, 0, r * 0.64);
  ctx.restore();
}
