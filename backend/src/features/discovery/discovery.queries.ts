import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from '../../core/http/pagination';
import { zQueryInt } from '../../core/http/zod.pipe';
import { BoundingBox } from '../../core/maps/geo';

/** Largest accepted viewport edge in degrees (~550 km at Liwa's latitude); bigger viewports are rejected. */
export const MAX_BBOX_SPAN_DEGREES = 5;
const MAX_CATEGORIES = 10;

const zLimit = zQueryInt(1, MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE);
const zCursor = z.string().min(1).max(200).optional();

/** `category=a,b` → normalized lower-case unique list (max 10 entries of ≤100 chars). */
const zCategories = z
  .string()
  .max(200)
  .transform((raw, ctx) => {
    const list = [...new Set(raw.split(',').map((c) => c.trim().toLowerCase()).filter(Boolean))];
    if (list.length > MAX_CATEGORIES || list.some((c) => c.length > 100)) {
      ctx.addIssue({ code: 'custom', message: `At most ${MAX_CATEGORIES} categories of up to 100 characters` });
      return z.NEVER;
    }
    return list;
  })
  .optional();

/** `bbox=west,south,east,north` in decimal degrees; validated and capped. */
export const zBbox = z
  .string()
  .max(200)
  .transform((raw, ctx): BoundingBox => {
    const parts = raw.split(',').map((s) => s.trim());
    const nums = parts.map((s) => (/^-?\d{1,3}(\.\d{1,12})?$/.test(s) ? Number(s) : Number.NaN));
    if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
      ctx.addIssue({ code: 'custom', message: 'bbox must be west,south,east,north in decimal degrees' });
      return z.NEVER;
    }
    const [west, south, east, north] = nums;
    if (west < -180 || east > 180 || south < -90 || north > 90) {
      ctx.addIssue({ code: 'custom', message: 'bbox coordinates are out of range' });
      return z.NEVER;
    }
    if (!(west < east) || !(south < north)) {
      ctx.addIssue({ code: 'custom', message: 'bbox must satisfy west < east and south < north' });
      return z.NEVER;
    }
    if (east - west > MAX_BBOX_SPAN_DEGREES || north - south > MAX_BBOX_SPAN_DEGREES) {
      ctx.addIssue({ code: 'custom', message: `bbox may span at most ${MAX_BBOX_SPAN_DEGREES} degrees per axis` });
      return z.NEVER;
    }
    return { west, south, east, north };
  });

export const ListBusinessesQuery = z.strictObject({
  regionId: z.uuid().optional(),
  category: zCategories,
  q: z
    .string()
    .max(200)
    .transform((s) => s.trim())
    .optional(),
  cursor: zCursor,
  limit: zLimit,
});
export type ListBusinessesQuery = z.infer<typeof ListBusinessesQuery>;

export const ListMapLocationsQuery = z.strictObject({
  regionId: z.uuid(),
  bbox: zBbox.optional(),
  /** Contract: `const: true`; only `openNow=true` is meaningful. */
  openNow: z.literal('true').optional(),
  category: zCategories,
  cursor: zCursor,
  limit: zLimit,
});
export type ListMapLocationsQuery = z.infer<typeof ListMapLocationsQuery>;
