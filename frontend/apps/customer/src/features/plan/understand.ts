// Reads a visitor's own words ("family of six, 4 hours, kids like camels, we want honey") into the fields of the
// Smart Explorer Route request. It runs in the browser and never guesses beyond what was written: anything it
// cannot map to a real filter is shown back as "not on Liwa yet" instead of being silently dropped.

export interface Interest {
  label: string;
  /** Words sent to the route planner; it matches them against business and product names. */
  terms: string[];
  /** False when Liwa has nothing to route to for it yet (shown, never sent). */
  supported: boolean;
}

export interface Understood {
  people?: number;
  kids: boolean;
  minutes: number;
  minutesStated: boolean;
  startsAt: Date;
  startStated: boolean;
  budgetMinor?: number;
  walking: boolean;
  interests: Interest[];
}

const INTERESTS: { label: string; re: RegExp; terms: string[] }[] = [
  { label: 'Honey', re: /\bhoney\b|عسل/i, terms: ['honey'] },
  { label: 'Dates', re: /\bdates?\b|\btamr\b|تمر|رطب/i, terms: ['date'] },
  { label: 'Coffee', re: /coffee|gahwa|qahwa|kahwa|قهوة/i, terms: ['coffee'] },
  { label: 'Spices', re: /spice|cardamom|saffron|بهار/i, terms: ['spice'] },
  { label: 'Crafts', re: /craft|handmade|hand-made|weav|woven|sadu|pottery|souvenir|gift|حرف|هدية/i, terms: ['woven', 'pottery', 'sadu', 'coaster', 'pouch'] },
  { label: 'Soap', re: /soap|صابون/i, terms: ['soap'] },
  { label: 'Camels', re: /camel|جمل|إبل|ابل|هجن/i, terms: ['camel'] },
  { label: 'Rides', re: /\brides?\b|quad|4x4|dune bash|adventure|جولة|مغامرة|دراجة/i, terms: ['ride'] },
  { label: 'Dunes', re: /sunset|moreeb|dunes?\b|sandboard|غروب|مرعب|المريب|كثبان/i, terms: ['dune', 'sandboard'] },
  { label: 'Falcons', re: /falcon|صقر|صقور/i, terms: ['falcon'] },
  { label: 'Stars', re: /\bstars?\b|stargaz|\bcamp\b|نجوم|مخيم/i, terms: ['night'] },
  { label: 'Food', re: /\blunch\b|\bdinner\b|\bbreakfast\b|restaurant|\beat\b|\bfood\b|\bmeals?\b|machboos|harees|غداء|عشاء|أكل|وجبة/i, terms: ['meal'] },
  { label: 'Sweets', re: /sweets?|luqaimat|dessert|chebab|حلو|لقيمات/i, terms: ['sweets'] },
  { label: 'Karak', re: /karak|\btea\b|كرك|شاي/i, terms: ['drinks'] },
];

const WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

function num(token: string): number | undefined {
  const n = Number(token);
  if (Number.isFinite(n)) return n;
  return WORDS[token.toLowerCase()];
}

const NUMBER = String.raw`(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;

function parsePeople(t: string): number | undefined {
  const family = t.match(new RegExp(String.raw`family of ${NUMBER}`, 'i'));
  if (family) return num(family[1]);
  const group = t.match(new RegExp(String.raw`\b${NUMBER}\s+(?:people|persons|adults|of us|guests|friends)\b`, 'i'));
  if (group) return num(group[1]);
  if (/\bcouple\b|\btwo of us\b|\bmy (?:wife|husband)\b/i.test(t)) return 2;
  if (/\bsolo\b|\balone\b|\bjust me\b|\bmyself\b/i.test(t)) return 1;
  return undefined;
}

function parseMinutes(t: string): number | undefined {
  if (/\b(?:all|full|whole) day\b/i.test(t)) return 480;
  if (/\bhalf (?:a )?day\b/i.test(t)) return 240;
  const hours = t.match(new RegExp(String.raw`\b${NUMBER}\s*(?:hours?|hrs?|h)\b`, 'i'));
  if (hours) {
    const h = num(hours[1]);
    if (h !== undefined) return Math.round(h * 60);
  }
  if (/\bhalf an hour\b/i.test(t)) return 30;
  const mins = t.match(/\b(\d+)\s*(?:minutes?|mins?)\b/i);
  if (mins) return Number(mins[1]);
  return undefined;
}

function parseBudget(t: string): number | undefined {
  const m = t.match(/(?:aed|dhs?|dirhams?)\s*(\d+)|(\d+)\s*(?:aed|dhs?|dirhams?)\b/i);
  if (!m) return undefined;
  return Number(m[1] ?? m[2]) * 100;
}

/** Midnight-based clock in Liwa (UTC+4, no daylight saving). */
const LIWA_OFFSET_HOURS = 4;

function liwaToday(now: Date): { y: number; m: number; d: number } {
  const shifted = new Date(now.getTime() + LIWA_OFFSET_HOURS * 3_600_000);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth(), d: shifted.getUTCDate() };
}

function liwaTime(now: Date, hour: number, minute: number, addDays = 0): Date {
  const { y, m, d } = liwaToday(now);
  return new Date(Date.UTC(y, m, d + addDays, hour - LIWA_OFFSET_HOURS, minute));
}

function parseStart(t: string, now: Date): { at: Date; stated: boolean } {
  const soon = new Date(now.getTime() + 2 * 60_000);
  const tomorrow = /\btomorrow\b|بكرة|غدا/i.test(t) ? 1 : 0;
  let hour: number | undefined;
  let minute = 0;
  const explicit =
    t.match(/\b(?:from|at|after|around|by|starting(?: at)?|start(?:ing)? at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i) ??
    t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (explicit) {
    hour = Number(explicit[1]);
    minute = Number(explicit[2] ?? 0);
    const half = explicit[3]?.toLowerCase();
    if (half === 'pm' && hour < 12) hour += 12;
    else if (half === 'am' && hour === 12) hour = 0;
    // Without am/pm, a visit "from 2" means the afternoon; "from 9" means the morning.
    else if (!half && hour >= 1 && hour <= 6) hour += 12;
  } else if (/\bmorning\b|صباح/i.test(t)) hour = 9;
  else if (/\bafternoon\b|عصر|ظهر/i.test(t)) hour = 14;
  else if (/\bevening\b|\btonight\b|مساء/i.test(t)) hour = 17;

  if (hour === undefined || hour > 23 || minute > 59) {
    return { at: tomorrow ? liwaTime(now, 9, 0, 1) : soon, stated: Boolean(tomorrow) };
  }
  let at = liwaTime(now, hour, minute, tomorrow);
  // A time that has already passed today means the same time tomorrow.
  if (at.getTime() < now.getTime() - 10 * 60_000) at = liwaTime(now, hour, minute, tomorrow + 1);
  if (at.getTime() < soon.getTime()) at = soon;
  return { at, stated: true };
}

export function understand(input: string, now = new Date()): Understood {
  const t = input.trim();
  const minutes = parseMinutes(t);
  const start = parseStart(t, now);
  const interests: Interest[] = INTERESTS.filter((i) => i.re.test(t)).map((i) => ({ label: i.label, terms: i.terms, supported: i.terms.length > 0 }));
  return {
    people: parsePeople(t),
    kids: /\bkids?\b|\bchild(?:ren)?\b|أطفال|اطفال/i.test(t),
    minutes: Math.min(720, Math.max(30, minutes ?? 180)),
    minutesStated: minutes !== undefined,
    startsAt: start.at,
    startStated: start.stated,
    budgetMinor: parseBudget(t),
    walking: /\bwalk(?:ing)?\b|\bon foot\b/i.test(t),
    interests,
  };
}

/** Words for the planner: every supported interest's terms, at most ten (the API's limit). */
export function plannerInterests(u: Understood): string[] {
  return [...new Set(u.interests.flatMap((i) => i.terms))].slice(0, 10);
}

export const EXAMPLES = [
  'Family of six, 4 hours, kids like camels and sweets',
  'Two of us from 4 pm, dune rides and dinner',
  'Just me, 2 hours, karak and crafts',
];
