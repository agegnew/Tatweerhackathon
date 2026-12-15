// The planned route that moves between screens: Ask Liwa → Plan my day ("Show on map"), Plan my day → sign in → back,
// and a saved route → the map. Kept in sessionStorage for 30 minutes (the life of a route preview on the server).
// Never holds the visitor's coordinates unless they chose "My location" for that plan (it is the route's start).
import type { RoutePreview, RouteUnderstanding } from './types';

const KEY = 'liwa.plan.result.v1';
const MAX_AGE_MS = 30 * 60_000;

/** Where a route starts (the same shape as Plan my day's start). */
export interface PlanStart {
  lat: number;
  lng: number;
  /** English name, the fallback when `place` is missing (a hand-off saved before it existed). */
  label: string;
  /** The visitor's own position. */
  mine: boolean;
  /** Which known start this is, so each screen names it in the reader's language. */
  place?: 'mine' | 'centre' | 'city';
}

export interface PlanAi {
  summary: string;
  stopNotes: { branchId: string; note: string }[];
  followUps: string[];
  understood: RouteUnderstanding | null;
  locale: 'en' | 'ar';
}

export interface PlanResult {
  v: 1;
  /** guide: from the chat; assistant: Plan my day with the AI; local: the planner without AI; saved: a saved route. */
  source: 'guide' | 'assistant' | 'local' | 'saved';
  createdAt: number;
  /** What the visitor typed on Plan my day ('' for the chat and saved routes). */
  text: string;
  start: PlanStart;
  preview: RoutePreview | null;
  ai?: PlanAi;
}

export function savePlanResult(result: PlanResult): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(result));
  } catch {
    // Private mode or full storage: the hand-off is a convenience only.
  }
}

function isPlanResult(value: unknown): value is PlanResult {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<PlanResult>;
  return (
    r.v === 1 &&
    typeof r.createdAt === 'number' &&
    typeof r.text === 'string' &&
    (r.source === 'guide' || r.source === 'assistant' || r.source === 'local' || r.source === 'saved') &&
    !!r.start &&
    typeof r.start.lat === 'number' &&
    typeof r.start.lng === 'number' &&
    (r.preview === null || (typeof r.preview === 'object' && Array.isArray(r.preview?.stops)))
  );
}

/** The last hand-off, or null when there is none, it is malformed, or older than 30 minutes. */
export function loadPlanResult(now = Date.now()): PlanResult | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlanResult(parsed)) return null;
    // A saved route keeps its own (30-day) life; a fresh plan expires with its preview.
    if (parsed.source !== 'saved' && now - parsed.createdAt > MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Fired on window after a hand-off, so a Plan my day page that is already open shows the new route. */
export const PLAN_HANDOFF_EVENT = 'liwa-plan-handoff';

/** Saves the hand-off (stamped now) and tells an open Plan my day page about it. */
export function handOffPlan(result: Omit<PlanResult, 'v' | 'createdAt'>): void {
  savePlanResult({ ...result, v: 1, createdAt: Date.now() });
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PLAN_HANDOFF_EVENT));
}

export function clearPlanResult(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

/** Arithmetic mean of the places, the same origin the server uses when no start is sent. */
export function centreOf(points: ReadonlyArray<{ latitude: number; longitude: number }>): { lat: number; lng: number } | null {
  if (!points.length) return null;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.latitude, lng: acc.lng + p.longitude }), { lat: 0, lng: 0 });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
}

/** The centre of the demo places (Palm Pantry, Dune Crafts, Oasis Roastery, Heritage Workshop) while the map loads. */
export const LIWA_CENTRE = { lat: 23.113, lng: 53.7845 };

/**
 * A walking route. The preview has no travel-mode field; its travel-estimate warning names the mode
 * ("… 4 km/h walking …", "… driving estimates …").
 */
export function isWalkingRoute(preview: Pick<RoutePreview, 'warnings'>): boolean {
  return preview.warnings.some((w) => /\bwalking\b/i.test(w)) && !preview.warnings.some((w) => /\bdriving\b/i.test(w));
}

/** A preview can still be saved until it expires on the server (30 minutes after it was planned). */
export function isPreviewExpired(preview: Pick<RoutePreview, 'expiresAt'>, now = Date.now()): boolean {
  const at = Date.parse(preview.expiresAt);
  return Number.isFinite(at) && now >= at;
}
