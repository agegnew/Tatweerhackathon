import { Db } from '../../../src/core/database/db';
import { createMediaAsset } from './media';

/** Live Liwa / Return to Liwa fixtures (BE-024, BE-028). Synthetic data only. */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const iso = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString();
export const hours = (n: number) => n * HOUR;
export const days = (n: number) => n * DAY;

/** An APPROVED short video of the business (direct SQL, bypassing upload/processing). */
export async function createVideoAsset(
  db: Db,
  opts: { businessId: string; regionId: string; uploadedBy: string; durationSeconds?: number | null; status?: 'APPROVED' | 'PROCESSING' | 'QUARANTINED' },
) {
  const asset = await createMediaAsset(db, { ...opts, kind: 'VIDEO', status: opts.status ?? 'APPROVED', altEn: 'Synthetic harvest clip' });
  await db.exec(`UPDATE media_assets SET mime_type = 'video/mp4', duration_seconds = $2 WHERE id = $1`, [
    asset.id,
    opts.durationSeconds === undefined ? 30 : opts.durationSeconds,
  ]);
  return asset;
}

/** A PostInput body: a live ANNOUNCEMENT window (started a minute ago, ends tomorrow) unless overridden. */
export function postBody(over: Record<string, unknown> = {}) {
  return {
    kind: 'ANNOUNCEMENT',
    title: { en: 'Fresh khalas harvest today (synthetic)', ar: 'حصاد خلاص طازج' },
    body: { en: 'Come by the festival stall.' },
    startsAt: iso(-60_000),
    endsAt: iso(days(1)),
    ...over,
  };
}

/** An EventInput body: a future event with an explicit public address and coordinates unless overridden. */
export function eventBody(over: Record<string, unknown> = {}) {
  return {
    title: { en: 'Liwa date tasting evening (synthetic)', ar: 'أمسية تذوق التمور' },
    description: { en: 'Taste this season’s dates with local farmers.' },
    startsAt: iso(days(3)),
    endsAt: iso(days(3) + hours(4)),
    publicAddress: 'Liwa Date Festival grounds, gate 2 (synthetic)',
    coordinates: { latitude: 23.11, longitude: 53.78 },
    ...over,
  };
}
