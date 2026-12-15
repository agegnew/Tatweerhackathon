// Glue between the AI route assistant's answer (`understood`) and Plan my day's own words and planner.
//  - toUnderstood: shows the AI's reading in Nati's "What we understood" chips.
//  - describeUnderstood: "Adjust" puts a sentence in the box that the local parser (understand.ts) reads back exactly.
//  - requestFromUnderstood / refreshRequest: re-plans without the AI ("Plan without interests", "Fewer stops").
import type { RouteUnderstanding } from '@/features/guide';
import type { Understood } from './understand';

/** The body of `POST /v1/routes/preview` (RouteRequest, strict). */
export interface RouteRequestBody {
  regionId: string;
  start: { latitude: number; longitude: number };
  startsAt: string;
  availableMinutes: number;
  interests: string[];
  travelMode: 'DRIVING' | 'WALKING';
  budgetMinor?: number;
  maxStops?: number;
  /** Businesses the visitor picked (Swap): planned first when open in time. */
  preferBusinessIds?: string[];
  /** Businesses the visitor swapped out. */
  avoidBusinessIds?: string[];
}

const FIFTEEN_MINUTES = 15 * 60_000;

/** "dates_and_honey" or "DATES_AND_HONEY" → "Dates and honey"; "coffee" → "Coffee". */
export function humanize(code: string): string {
  const words = code.replaceAll('_', ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function toUnderstood(u: RouteUnderstanding, now = new Date()): Understood {
  const startsAt = new Date(u.startsAt);
  const at = startsAt.getTime();
  return {
    kids: false,
    minutes: u.availableMinutes,
    minutesStated: true,
    startsAt: Number.isFinite(at) ? startsAt : now,
    startStated: Number.isFinite(at) && at - now.getTime() > FIFTEEN_MINUTES,
    budgetMinor: u.budgetMinor,
    walking: u.travelMode === 'WALKING',
    // The planner says "Matches your interests: crafts." with the same words, so matchedFrom() finds these labels.
    interests: u.interests.map((i) => ({ label: humanize(i), terms: [i.toLowerCase()], supported: true })),
  };
}

const liwaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
const liwaClock = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dubai', hour: 'numeric', minute: '2-digit', hour12: true });

function dayNumber(d: Date): number {
  // yyyy-mm-dd in Liwa → whole days since the epoch, to compare calendar days.
  return Math.round(Date.parse(`${liwaDay.format(d)}T00:00:00Z`) / 86_400_000);
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * A sentence the local parser reads back as the same plan, e.g.
 * `{availableMinutes:120, interests:['coffee','crafts'], budgetMinor:10000, travelMode:'DRIVING'}` → "2 hours, coffee and crafts, under AED 100".
 * A start more than one day ahead cannot be said this way, so it is left out (the chips show what will be used).
 */
export function describeUnderstood(u: RouteUnderstanding, now = new Date()): string {
  const parts: string[] = [];
  const m = Math.round(u.availableMinutes);
  parts.push(m % 60 === 0 ? `${m / 60} ${m === 60 ? 'hour' : 'hours'}` : `${m} minutes`);

  const startsAt = new Date(u.startsAt);
  if (Number.isFinite(startsAt.getTime()) && startsAt.getTime() - now.getTime() > FIFTEEN_MINUTES) {
    const days = dayNumber(startsAt) - dayNumber(now);
    const clock = liwaClock.format(startsAt).replace(/ | /g, ' ').toLowerCase();
    if (days === 0) parts.push(`from ${clock}`);
    else if (days === 1) parts.push(`tomorrow from ${clock}`);
  }

  const interests = [...new Set(u.interests.map((i) => humanize(i).toLowerCase()).filter(Boolean))];
  if (interests.length) parts.push(joinWords(interests));
  if (u.budgetMinor !== undefined && u.budgetMinor !== null) parts.push(`under AED ${Math.round(u.budgetMinor / 100)}`);
  if (u.travelMode === 'WALKING') parts.push('on foot');
  return parts.join(', ');
}

/** `startsAt` must not be in the past (the API allows 5 min); the AI's "now" is often a minute old already. */
function notBefore(iso: string, nowMs: number): string {
  const at = Date.parse(iso);
  return new Date(Math.max(Number.isFinite(at) ? at : 0, nowMs + 60_000)).toISOString();
}

export function requestFromUnderstood(
  u: RouteUnderstanding,
  regionId: string,
  start: { lat: number; lng: number },
  overrides: Partial<Pick<RouteRequestBody, 'interests' | 'maxStops'>> = {},
  nowMs = Date.now(),
): RouteRequestBody {
  return {
    regionId,
    start: { latitude: start.lat, longitude: start.lng },
    startsAt: notBefore(u.startsAt, nowMs),
    availableMinutes: Math.min(1440, Math.max(15, Math.round(u.availableMinutes))),
    interests: u.interests.slice(0, 10),
    travelMode: u.travelMode,
    ...(u.budgetMinor !== undefined && u.budgetMinor !== null ? { budgetMinor: u.budgetMinor } : {}),
    ...(u.maxStops ? { maxStops: u.maxStops } : {}),
    ...overrides,
  };
}

/** The same request again a little later (for "Fewer stops"), with a start that is still allowed. */
export function refreshRequest(body: RouteRequestBody, overrides: Partial<RouteRequestBody> = {}, nowMs = Date.now()): RouteRequestBody {
  return { ...body, startsAt: notBefore(body.startsAt, nowMs), ...overrides };
}
