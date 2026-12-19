import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { DomainError } from '../../core/http/errors';
import { GeoPoint } from '../../core/maps/geo';
import { Actor } from '../../core/security/actor';
import { localTimeOf } from '../discovery/time-zone';
import { RoutePreviewDto, RoutesService } from '../routes/routes.service';
import { GuideCatalog, GuidePlace, GuideRegion } from './guide-catalog.service';

const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object' as const,
  properties,
  required,
  additionalProperties: false,
});

/**
 * Read-only tools of the Liwa Guide. Stable order and wording (they are part of the cached prompt prefix).
 * Schemas are strict; numeric bounds are enforced server-side (ToolInputs) because strict schemas keep them loose.
 */
export const GUIDE_TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'search_places',
    description:
      'Search the verified local businesses visible on the Liwa map right now. Matches keywords (English or Arabic) against ' +
      'names, categories, products and descriptions. Returns places nearest first with distance, opening status for the next ' +
      '24 hours, lowest listed price and product highlights, plus every category code available in the area. Call it with ' +
      'query null and no categories to see everything.',
    strict: true,
    input_schema: obj({
      query: { type: ['string', 'null'], description: 'Keywords such as "dates", "coffee", "قهوة", or null for all places.' },
      categories: { type: 'array', items: { type: 'string' }, description: 'Category codes to filter by (from availableCategories); [] for any.' },
      openNow: { type: 'boolean', description: 'true to return only places open at this moment.' },
      limit: { type: 'integer', description: 'How many places to return, 1 to 10.' },
    }),
  },
  {
    name: 'get_place_details',
    description:
      "One place's storefront: description, public address, products with prices, running offers and the passport challenges " +
      'a visit or purchase there can count toward. Use a businessId returned by search_places.',
    strict: true,
    input_schema: obj({ businessId: { type: 'string', description: 'The businessId from search_places.' } }),
  },
  {
    name: 'plan_route',
    description:
      "Build a timed visiting route with Liwa's deterministic route planner. It checks opening hours for the whole visit, " +
      'travel time, the budget and the interests, and returns the ordered stops (20 minutes each) with arrival times, ' +
      'estimated spend and warnings. Interests are matched against category codes and product names, so prefer category ' +
      'codes from search_places (for example "dates", "coffee"). Use an empty interests list for a general route. If no stop ' +
      'fits, read the warnings and try again with fewer constraints.',
    strict: true,
    input_schema: obj({
      availableMinutes: { type: 'integer', description: 'Time the visitor has, 15 to 1440 minutes.' },
      interests: { type: 'array', items: { type: 'string' }, description: 'Category codes or product keywords; [] for any.' },
      budgetAed: { type: ['number', 'null'], description: 'Spending budget in AED, 0 for no purchases, null if not stated.' },
      travelMode: { type: 'string', enum: ['DRIVING', 'WALKING'] },
      maxStops: { type: ['integer', 'null'], description: '1 to 8 stops, or null for the default (5).' },
      startInMinutes: { type: ['integer', 'null'], description: 'Minutes from the requested start time to leave, or null to leave then.' },
    }),
  },
  {
    name: 'list_events',
    description: 'Current and upcoming public events in the region (Return to Liwa events), with dates, place and price.',
    strict: true,
    input_schema: obj({}),
  },
  {
    name: 'list_passport_challenges',
    description: 'Live Liwa Passport challenges in the region: what to collect, how many stamps, which places count, and the reward.',
    strict: true,
    input_schema: obj({}),
  },
  {
    name: 'list_champions',
    description:
      "Official results of Liwa's date competitions (for example the Liwa Dates Festival), entered by the region's community admin " +
      'as verified badges: which farm won which variety (category) and place, in which season, with the source link. Use it for ' +
      'questions like "who has the best Khalas". Pass a variety to filter, or null for all.',
    strict: true,
    input_schema: obj({ category: { type: ['string', 'null'], description: 'A variety such as "Khalas", or null for every category.' } }),
  },
  {
    name: 'list_book_ahead',
    description:
      'What visitors can book now for later in the year from Liwa farms and makers, paying a deposit now and the rest on delivery: ' +
      'BISHARA (the first rutab of the season, sent as a gift to named people in the UAE on the day it is picked), TANBEET (a kit of ' +
      'fresh pollen spathes to pollinate a date palm at home, with a care calendar up to the Kharayef Al Bayt home-harvest ' +
      'competition in July), CHAMPION (dates from a farm that won an official competition) and MADE_TO_ORDER (Talli or Sadu made ' +
      'for an occasion such as Eid or a wedding). Returns price, deposit, the delivery window and places left.',
    strict: true,
    input_schema: obj({}),
  },
];

const ToolInputs = {
  search_places: z.strictObject({
    query: z.string().max(200).nullable(),
    categories: z.array(z.string().max(100)).max(10),
    openNow: z.boolean(),
    limit: z.number().int().transform((n) => Math.min(10, Math.max(1, n))),
  }),
  get_place_details: z.strictObject({ businessId: z.string().max(100) }),
  plan_route: z.strictObject({
    availableMinutes: z.number().int().transform((n) => Math.min(1440, Math.max(15, n))),
    interests: z.array(z.string().max(100)).max(10),
    budgetAed: z.number().min(0).max(1_000_000).nullable(),
    travelMode: z.enum(['DRIVING', 'WALKING']),
    maxStops: z.number().int().nullable().transform((n) => (n === null ? null : Math.min(8, Math.max(1, n)))),
    startInMinutes: z.number().int().nullable().transform((n) => (n === null ? 0 : Math.min(7 * 1440, Math.max(0, n)))),
  }),
  list_events: z.strictObject({}),
  list_passport_challenges: z.strictObject({}),
  list_champions: z.strictObject({ category: z.string().max(40).nullable() }),
  list_book_ahead: z.strictObject({}),
};

export interface GuideRequestContext {
  actor: Actor;
  region: GuideRegion;
  /** Reference point for distances and routes: the visitor's position, else the area centre. Never sent to the model. */
  origin: GeoPoint;
  originIsVisitor: boolean;
  /** Earliest route departure (the request's startsAt, else now). */
  startsAt: Date;
  now: Date;
}

/** What plan_route understood, echoed to the client (server-side values, not model text). */
export interface UnderstoodRoute {
  startsAt: string;
  availableMinutes: number;
  interests: string[];
  budgetMinor?: number;
  travelMode: 'DRIVING' | 'WALKING';
  maxStops?: number;
}

export interface ToolOutcome {
  text: string;
  isError: boolean;
}

const aed = (minor: number) => `AED ${(minor / 100).toFixed(2)}`;
const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);
const MAX_TOOL_RESULT_CHARS = 12_000;
/** Route plans one guide answer may make (each is a full planner run). */
export const MAX_PLANS_PER_REQUEST = 3;

/**
 * Distances and travel times are coarsened before they reach the model, so a set of distances to known places cannot
 * be turned back into the visitor's position. Exact distances stay in the server-built place cards.
 */
export function roughDistance(meters: number): string {
  if (meters < 1000) return 'under 1 km';
  if (meters < 10_000) return `about ${Math.round(meters / 1000)} km`;
  return `about ${Math.round(meters / 5000) * 5} km`;
}

export function roughMinutes(seconds: number): number {
  return seconds <= 0 ? 0 : Math.max(5, Math.round(seconds / 300) * 5);
}

/**
 * Executes the guide's tools for one request and remembers what they returned, so the final answer can only point
 * at places and routes the server actually produced in this request.
 */
export class GuideToolbox {
  private placesCache: GuidePlace[] | null = null;
  /** Places the model has been shown in this request, by businessId. */
  readonly seenPlaces = new Map<string, GuidePlace>();
  /** Route previews created in this request, in order. */
  readonly routes = new Map<string, { preview: RoutePreviewDto; understood: UnderstoodRoute }>();
  calls = 0;

  constructor(
    private readonly catalog: GuideCatalog,
    private readonly routesService: RoutesService,
    private readonly ctx: GuideRequestContext,
  ) {}

  get lastRoute(): { preview: RoutePreviewDto; understood: UnderstoodRoute } | null {
    const all = [...this.routes.values()];
    return all.length ? all[all.length - 1] : null;
  }

  async run(name: string, input: unknown): Promise<ToolOutcome> {
    this.calls++;
    try {
      const text = await this.dispatch(name, input);
      return { text: clip(text, MAX_TOOL_RESULT_CHARS), isError: false };
    } catch (err) {
      if (err instanceof z.ZodError) return { text: `Invalid input: ${err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, isError: true };
      if (err instanceof DomainError) return { text: `${err.code}: ${err.message}`, isError: true };
      throw err;
    }
  }

  private async dispatch(name: string, input: unknown): Promise<string> {
    switch (name) {
      case 'search_places':
        return this.searchPlaces(ToolInputs.search_places.parse(input));
      case 'get_place_details':
        return this.placeDetails(ToolInputs.get_place_details.parse(input));
      case 'plan_route':
        return this.planRoute(ToolInputs.plan_route.parse(input));
      case 'list_events':
        ToolInputs.list_events.parse(input);
        return this.listEvents();
      case 'list_passport_challenges':
        ToolInputs.list_passport_challenges.parse(input);
        return this.listChallenges();
      case 'list_champions':
        return this.listChampions(ToolInputs.list_champions.parse(input));
      case 'list_book_ahead':
        ToolInputs.list_book_ahead.parse(input);
        return this.listBookAhead();
      default:
        return JSON.stringify({ error: `Unknown tool ${name}` });
    }
  }

  private async places(): Promise<GuidePlace[]> {
    this.placesCache ??= await this.catalog.places(this.ctx.region, this.ctx.origin, this.ctx.now);
    return this.placesCache;
  }

  private remember(p: GuidePlace) {
    this.seenPlaces.set(p.businessId, p);
  }

  private placeView(p: GuidePlace) {
    return {
      businessId: p.businessId,
      name: p.name.en,
      ...(p.name.ar ? { nameAr: p.name.ar } : {}),
      category: p.category,
      categories: p.categories,
      about: clip(p.description.en, 240),
      distance: roughDistance(p.distanceMeters),
      openNow: p.openNow,
      hours: p.hoursNext24h,
      priceFrom: p.priceFromMinor === null ? null : aed(p.priceFromMinor),
      highlights: p.products.slice(0, 5).map((x) => `${x.nameEn} (${x.category.toLowerCase()}) from ${aed(x.minPriceMinor)}`),
      passportChallenges: p.challengeIds.length,
    };
  }

  private async searchPlaces(input: z.infer<typeof ToolInputs.search_places>): Promise<string> {
    const all = await this.places();
    const wanted = new Set(input.categories.map((c) => c.trim().toLowerCase()).filter(Boolean));
    const tokens = [...new Set((input.query ?? '').toLowerCase().split(/[\s,.;:!?،؛()"'/]+/u).filter((t) => t.length >= 2))].slice(0, 8);
    const scored = all
      .filter((p) => !input.openNow || p.openNow)
      .filter((p) => !wanted.size || p.categories.some((c) => wanted.has(c.toLowerCase())))
      .map((p) => {
        const hay = [p.name.en, p.name.ar ?? '', p.category, ...p.categories, p.description.en, p.description.ar ?? '',
          ...p.products.flatMap((x) => [x.nameEn, x.nameAr ?? '', x.category])].join(' ').toLowerCase();
        const score = tokens.filter((t) => hay.includes(t)).length + (p.categories.some((c) => tokens.includes(c.toLowerCase())) ? 2 : 0);
        return { p, score };
      })
      .filter((x) => !tokens.length || x.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.p.openNow) - Number(a.p.openNow) || a.p.distanceMeters - b.p.distanceMeters)
      .slice(0, input.limit);
    for (const { p } of scored) this.remember(p);
    return JSON.stringify({
      distancesFrom: this.ctx.originIsVisitor ? 'the visitor' : 'the centre of the area (the visitor has not shared a location)',
      places: scored.map(({ p }) => this.placeView(p)),
      availableCategories: [...new Set(all.flatMap((p) => p.categories))].sort(),
      ...(scored.length ? {} : { note: 'No place matched. Try other keywords, fewer categories, or openNow false.' }),
    });
  }

  private async placeDetails(input: z.infer<typeof ToolInputs.get_place_details>): Promise<string> {
    const place = (await this.places()).find((p) => p.businessId === input.businessId);
    if (!place) return JSON.stringify({ error: 'No visible place has this businessId. Use search_places first.' });
    this.remember(place);
    const d = await this.catalog.details(place);
    return JSON.stringify({
      ...this.placeView(place),
      about: clip(d.description.en, 600),
      ...(d.description.ar ? { aboutAr: clip(d.description.ar, 600) } : {}),
      branch: d.branchName,
      address: d.publicAddress,
      products: d.products.map((x) => ({
        name: x.nameEn,
        ...(x.nameAr ? { nameAr: x.nameAr } : {}),
        category: x.category,
        price: aed(x.minPriceMinor),
        ...(x.description ? { about: clip(x.description, 160) } : {}),
      })),
      offers: d.offers,
      passportChallenges: d.challenges.map((c) => ({ title: c.title, ...(c.titleAr ? { titleAr: c.titleAr } : {}) })),
    });
  }

  private async planRoute(input: z.infer<typeof ToolInputs.plan_route>): Promise<string> {
    if (this.routes.size >= MAX_PLANS_PER_REQUEST) {
      return JSON.stringify({ error: `At most ${MAX_PLANS_PER_REQUEST} route plans per answer. Present the best plan you have.` });
    }
    const startsAt = new Date(Math.max(this.ctx.startsAt.getTime(), this.ctx.now.getTime()) + input.startInMinutes * 60_000);
    const budgetMinor = input.budgetAed === null ? undefined : Math.round(input.budgetAed * 100);
    const interests = [...new Set(input.interests.map((i) => i.trim().toLowerCase()).filter(Boolean))].slice(0, 10);
    const preview = await this.routesService.preview(
      this.ctx.actor,
      {
        regionId: this.ctx.region.id,
        start: this.ctx.origin,
        startsAt: startsAt.toISOString(),
        availableMinutes: input.availableMinutes,
        ...(budgetMinor !== undefined ? { budgetMinor } : {}),
        interests,
        travelMode: input.travelMode,
        ...(input.maxStops !== null ? { maxStops: input.maxStops } : {}),
      },
      this.ctx.now,
      // The guide's own, stricter limits already apply; its plans do not use up the route planner's budget.
      { rateLimited: false },
    );
    const understood: UnderstoodRoute = {
      startsAt: startsAt.toISOString(),
      availableMinutes: input.availableMinutes,
      interests,
      travelMode: input.travelMode,
      ...(budgetMinor !== undefined ? { budgetMinor } : {}),
      ...(input.maxStops !== null ? { maxStops: input.maxStops } : {}),
    };
    this.routes.set(preview.id, { preview, understood });
    const byBusiness = new Map((await this.places()).map((p) => [p.businessId, p]));
    if (preview.stops.some((s) => !byBusiness.has(s.businessId))) {
      // A stall that only opens later in the plan is not in the "from now" list: look the stops up at their start.
      for (const p of await this.catalog.places(this.ctx.region, this.ctx.origin, startsAt)) {
        if (!byBusiness.has(p.businessId)) byBusiness.set(p.businessId, p);
      }
    }
    const tz = this.ctx.region.timezone;
    return JSON.stringify({
      routePreviewId: preview.id,
      startsFrom: this.ctx.originIsVisitor ? 'the visitor' : 'the centre of the area (no location shared)',
      stops: preview.stops.map((s, i) => {
        const place = byBusiness.get(s.businessId);
        if (place) this.remember(place);
        return {
          order: i + 1,
          businessId: s.businessId,
          branchId: s.branchId,
          name: place?.name.en ?? 'Unnamed stop (do not guess its name)',
          ...(place?.name.ar ? { nameAr: place.name.ar } : {}),
          category: place?.category ?? null,
          arrive: localTimeOf(new Date(s.arrivalAt), tz),
          leave: localTimeOf(new Date(s.departureAt), tz),
          ...(s.travelSeconds !== undefined ? { travelMinutes: roughMinutes(s.travelSeconds) } : {}),
          estimatedSpend: aed(s.estimatedSpendMinor),
          plannerReason: s.reason,
        };
      }),
      estimatedSpend: aed(preview.estimatedSpendMinor),
      ...(preview.estimatedTravelSeconds !== undefined ? { travelMinutes: roughMinutes(preview.estimatedTravelSeconds) } : {}),
      warnings: preview.warnings,
    });
  }

  private async listEvents(): Promise<string> {
    const events = await this.catalog.upcomingEvents(this.ctx.region.id, this.ctx.now);
    const tz = this.ctx.region.timezone;
    const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
    return JSON.stringify({
      events: events.map((e) => ({
        title: e.title.en,
        ...(e.title.ar ? { titleAr: e.title.ar } : {}),
        about: clip(e.description.en ?? '', 300),
        when: `${day(e.startsAt)} ${localTimeOf(new Date(e.startsAt), tz)} – ${day(e.endsAt)} ${localTimeOf(new Date(e.endsAt), tz)}`,
        status: e.status,
        place: e.publicAddress ?? null,
        price: e.priceMinor === undefined ? null : e.priceMinor === 0 ? 'Free' : aed(e.priceMinor),
      })),
      ...(events.length ? {} : { note: 'No public events are scheduled right now.' }),
    });
  }

  private async listChallenges(): Promise<string> {
    const [challenges, places] = await Promise.all([this.catalog.liveChallenges(this.ctx.region.id), this.places()]);
    const names = new Map(places.map((p) => [p.businessId, p.name]));
    return JSON.stringify({
      challenges: challenges.map((c) => ({
        title: c.title.en,
        ...(c.title.ar ? { titleAr: c.title.ar } : {}),
        stampsNeeded: c.rules.targetCount,
        ...(c.rules.minimumDistinctBusinesses ? { distinctPlacesNeeded: c.rules.minimumDistinctBusinesses } : {}),
        // Place names in both languages, so an Arabic answer can name them in Arabic (nameAr when the shop has one).
        countsAt: (c.rules.eligibleBusinessIds ?? [])
          .map((id) => names.get(id))
          .filter((n): n is GuidePlace['name'] => !!n)
          .map((n) => ({ name: n.en, ...(n.ar ? { nameAr: n.ar } : {}) })),
        endsAt: c.endsAt.slice(0, 10),
        ...(c.rewardSummary ? { reward: c.rewardSummary } : {}),
      })),
      ...(challenges.length ? {} : { note: 'No passport challenges are running right now.' }),
    });
  }

  /** Places named by a tool result become valid answer cards, like search results. */
  private async rememberIds(businessIds: string[]): Promise<void> {
    const byId = new Map((await this.places()).map((p) => [p.businessId, p]));
    for (const id of businessIds) {
      const p = byId.get(id);
      if (p) this.remember(p);
    }
  }

  private async listChampions(input: z.infer<typeof ToolInputs.list_champions>): Promise<string> {
    const awards = await this.catalog.champions(this.ctx.region.id, input.category);
    await this.rememberIds(awards.map((a) => a.businessId));
    return JSON.stringify({
      champions: awards.map((a) => ({
        businessId: a.businessId,
        farm: a.business.name.en,
        ...(a.business.name.ar ? { farmAr: a.business.name.ar } : {}),
        competition: a.competition.en,
        category: a.category.en,
        ...(a.category.ar ? { categoryAr: a.category.ar } : {}),
        place: a.place,
        season: a.seasonYear,
        ...(a.sourceUrl ? { source: a.sourceUrl } : {}),
      })),
      ...(awards.length ? {} : { note: 'No verified competition results are entered for this region yet.' }),
    });
  }

  private async listBookAhead(): Promise<string> {
    const offers = await this.catalog.bookAhead(this.ctx.region.id);
    await this.rememberIds(offers.map((o) => o.businessId));
    return JSON.stringify({
      bookAhead: offers.map((o) => ({
        businessId: o.businessId,
        place: o.business.name.en,
        ...(o.business.name.ar ? { placeAr: o.business.name.ar } : {}),
        kind: o.kind,
        title: o.title.en,
        ...(o.title.ar ? { titleAr: o.title.ar } : {}),
        unit: o.unit.en,
        ...(o.variety ? { variety: o.variety } : {}),
        price: aed(o.priceMinor),
        depositNow: aed(o.depositMinor),
        window: `${o.windowStart} to ${o.windowEnd}`,
        ...(o.occasions.length ? { occasions: o.occasions } : {}),
        ...(o.award ? { award: `${o.award.category.en}, place ${o.award.place}, ${o.award.competition.en} ${o.award.seasonYear}` } : {}),
        placesLeft: o.left,
        status: o.status === 'READY' ? 'Ready now' : 'Taking bookings',
      })),
      ...(offers.length ? {} : { note: 'Nothing is open for booking ahead right now.' }),
    });
  }
}
