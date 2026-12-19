// My Liwa story: which stops the flight visits and how the camera moves between them. Pure, so the rules are tested.
// The trip is what the passport proves: shops where the visitor really was, in the order they went.
import type { FlightCamera, FlightLeg } from '@/features/map';

export const STORY_MS = 15_000;
const INTRO_MS = 2200;
const OUTRO_MS = 2400;
/** The whole way stays in view for a moment before the picture comes. */
const REST_MS = 700;
/** More stops than this and the flight becomes a blur. */
const MAX_STOPS = 5;
/** A short trip is a shorter film, not a slower one. */
const LONGEST_HOP_MS = 1900;
const STAY_MS = 1000;
/** Points per bend of the line. */
const STEPS = 16;

export interface StoryStamp {
  businessId: string;
  status: string;
  channel: string;
  awardedAt: string;
}

export interface StoryStop {
  businessId: string;
  lng: number;
  lat: number;
  at: string;
}

export interface Story {
  /** The stops the flight visits, first to last. */
  stops: StoryStop[];
  /** Every shop visited, also the ones the flight passes by. */
  all: StoryStop[];
  total: number;
  days: number;
}

type Point = [number, number];

/** The UAE calendar day: UTC+4 all year. */
const liwaDay = (at: string) => new Date(Date.parse(at) + 4 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** First active stamp per shop, in time order. Orders made from home are not part of the trip. */
export function buildStory(stamps: readonly StoryStamp[], where: ReadonlyMap<string, { lng: number; lat: number }>): Story {
  const trip = stamps
    .filter((s) => s.status === 'ACTIVE' && s.channel !== 'ONLINE' && s.channel !== 'BOX' && where.has(s.businessId))
    .sort((a, b) => Date.parse(a.awardedAt) - Date.parse(b.awardedAt));
  const first = new Map<string, StoryStop>();
  for (const s of trip) {
    if (!first.has(s.businessId)) first.set(s.businessId, { businessId: s.businessId, ...where.get(s.businessId)!, at: s.awardedAt });
  }
  const all = [...first.values()];
  // Keep the first and the last stop, and spread the others over the trip.
  const stops = all.length <= MAX_STOPS ? all : Array.from({ length: MAX_STOPS }, (_, i) => all[Math.round((i * (all.length - 1)) / (MAX_STOPS - 1))]);
  return { stops, all, total: all.length, days: new Set(trip.map((s) => liwaDay(s.awardedAt))).size };
}

export const canPlay = (story: Story): boolean => story.stops.length >= 2;

/** The way between the stops, gently bent: nobody crosses the dunes in a straight line. */
export function storyLine(stops: readonly StoryStop[]): Point[] {
  const points: Point[] = [];
  stops.forEach((to, i) => {
    const from = stops[i - 1];
    if (!from) return void points.push([to.lng, to.lat]);
    const side = i % 2 ? 0.16 : -0.16;
    const bend: Point = [(from.lng + to.lng) / 2 + (to.lat - from.lat) * side, (from.lat + to.lat) / 2 - (to.lng - from.lng) * side];
    for (let step = 1; step <= STEPS; step += 1) {
      const t = step / STEPS;
      const mix = (a: number, b: number, c: number) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
      points.push([mix(from.lng, bend[0], to.lng), mix(from.lat, bend[1], to.lat)]);
    }
  });
  return points;
}

/** How much of the line lies behind each stop, 0 to 1. */
function reached(stops: readonly StoryStop[]): number[] {
  const line = storyLine(stops);
  const shrink = Math.cos(((stops[0]?.lat ?? 0) * Math.PI) / 180);
  const lengths = [0];
  for (let i = 1; i < line.length; i += 1) {
    lengths.push(lengths[i - 1] + Math.hypot((line[i][0] - line[i - 1][0]) * shrink, line[i][1] - line[i - 1][1]));
  }
  const total = lengths[lengths.length - 1] || 1;
  return stops.map((_, i) => Math.round((lengths[i * STEPS] / total) * 1000) / 1000);
}

const PADDING = { top: 170, bottom: 60, left: 0, right: 0 };

/** Where the film opens: high above the first stop. */
export function storyStart(stops: readonly StoryStop[]): FlightCamera {
  return { center: [stops[0]?.lng ?? 53.77, stops[0]?.lat ?? 23.1], zoom: 10.6, pitch: 40, bearing: -24, padding: PADDING };
}

/** Into the first stop, from stop to stop, then back up until the whole way is in view. */
export function storyLegs(stops: readonly StoryStop[]): FlightLeg[] {
  const line = reached(stops);
  const hops = stops.length - 1;
  const hop = Math.min(LONGEST_HOP_MS, Math.floor((STORY_MS - INTRO_MS - OUTRO_MS - REST_MS - stops.length * STAY_MS) / Math.max(1, hops)));
  const legs: FlightLeg[] = stops.map((stop, i) => ({
    center: [stop.lng, stop.lat],
    zoom: 14.1,
    pitch: 64,
    bearing: -6 + i * 14,
    padding: PADDING,
    duration: i === 0 ? INTRO_MS : hop,
    hold: STAY_MS,
    line: line[i],
  }));
  const lngs = stops.map((s) => s.lng);
  const lats = stops.map((s) => s.lat);
  const width = Math.max(Math.max(...lngs) - Math.min(...lngs), (Math.max(...lats) - Math.min(...lats)) * 0.8, 0.004);
  legs.push({
    center: [(Math.max(...lngs) + Math.min(...lngs)) / 2, (Math.max(...lats) + Math.min(...lats)) / 2],
    // A phone is 390 px wide; a map tile at zoom 0 is 512 px for 360 degrees.
    zoom: Math.min(13.6, Math.log2((360 * 390) / (512 * width * 1.5))),
    pitch: 48,
    bearing: 0,
    duration: OUTRO_MS,
    hold: REST_MS,
    even: true,
    line: 1,
  });
  return legs;
}
