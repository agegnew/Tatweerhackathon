// The Liwa Box's 3D art: the gift box in layers (back, front, lid) and a transparent cutout per box product, all
// rendered in Blender in one light so they match (liwa-build-notes/box3d/liwa_box.py). Slot positions come from the
// same camera, so an item drawn at a slot sits on the paper filling between the back and the front layer.
import stage from './box-stage.json';

export type BoxArt =
  | 'honey-jar'
  | 'dates-pack'
  | 'coffee-pack'
  | 'woven-coaster'
  | 'soap'
  | 'palm-bookmark'
  | 'date-syrup'
  | 'roasted-coffee'
  | 'spice-pouch'
  | 'heritage-print'
  | 'woven-pouch'
  | 'mini-pottery';

/** First match wins, so the narrower words come first ("Spice pouch" before "pouch", "Date syrup" before "date"). */
const MATCH: [RegExp, BoxArt][] = [
  [/honey|عسل/i, 'honey-jar'],
  [/syrup|دبس/i, 'date-syrup'],
  [/roast|محمص/i, 'roasted-coffee'],
  [/coffee|gahwa|qahwa|قهوة/i, 'coffee-pack'],
  [/spice|بهار/i, 'spice-pouch'],
  [/coaster|قاعدة/i, 'woven-coaster'],
  [/bookmark|frond|فاصل/i, 'palm-bookmark'],
  [/print|لوحة/i, 'heritage-print'],
  [/pottery|clay|فخار/i, 'mini-pottery'],
  [/pouch|purse|حقيبة/i, 'woven-pouch'],
  [/soap|صابون/i, 'soap'],
  [/date|tamr|khalas|تمر/i, 'dates-pack'],
];

export function boxArtFor(label: string): BoxArt | null {
  return MATCH.find(([re]) => re.test(label))?.[1] ?? null;
}

export const boxArtSrc = (art: BoxArt) => `/box/items/${art}.webp`;

/** The same product lying flat, seen from above (the builder's box; liwa_box_top.py). */
export const flatArtSrc = (art: BoxArt) => `/box/flat/${art}.webp`;

export const BOX_LAYERS = { back: '/box/box-back.webp', front: '/box/box-front.webp', lid: '/box/box-lid.webp' } as const;

/** How tall each item stands, in the box's units (the box is 2 wide; the filling leaves about 0.46 below the rim). */
export const ART_HEIGHT: Record<BoxArt, number> = {
  'honey-jar': 0.62,
  'dates-pack': 0.42,
  'coffee-pack': 0.74,
  'woven-coaster': 0.62,
  soap: 0.48,
  'palm-bookmark': 0.84,
  'date-syrup': 0.82,
  'roasted-coffee': 0.64,
  'spice-pouch': 0.52,
  'heritage-print': 0.5,
  'woven-pouch': 0.44,
  'mini-pottery': 0.56,
};

export interface Slot {
  /** Back or front row. */
  row: 'back' | 'front';
  /** Where the item's base sits, as fractions of the stage (x from the left, y from the top). */
  x: number;
  y: number;
  /** One box unit, as a fraction of the stage height, at this depth. */
  unit: number;
}

export const STAGE_ASPECT: number = stage.aspect;
export const SLOTS: Slot[] = stage.slots as Slot[];

/** Slots fill from the middle out, alternating rows, so a few items already look like a box. */
export const FILL_ORDER = [2, 7, 1, 8, 3, 6, 0, 9, 4, 5];

/** Keeps every placed item where it is and puts newcomers in the next free slot. Extra items (beyond the slots) wait. */
export function placeItems(prev: Record<string, number>, ids: string[]): Record<string, number> {
  const next: Record<string, number> = {};
  for (const id of ids) if (prev[id] !== undefined) next[id] = prev[id];
  const used = new Set(Object.values(next));
  for (const id of ids) {
    if (next[id] !== undefined) continue;
    const free = FILL_ORDER.find((s) => !used.has(s));
    if (free === undefined) break;
    next[id] = free;
    used.add(free);
  }
  return next;
}
