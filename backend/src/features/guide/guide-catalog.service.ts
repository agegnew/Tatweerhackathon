import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { GeoPoint } from '../../core/maps/geo';
import { ChallengesService } from '../challenges/challenges.service';
import { DiscoveryService, RouteCandidate } from '../discovery/discovery.service';
import { BranchSchedule, isOpenAt, windowsBetween } from '../discovery/opening-hours';
import { OpeningHoursService } from '../discovery/opening-hours.service';
import { localTimeOf } from '../discovery/time-zone';
import { EventsService } from '../events/events.service';
import { OffersService } from '../offers/offers.service';
import { AwardDto, AwardsService } from '../seasons/awards.service';
import { SeasonOfferDto, SeasonsService } from '../seasons/seasons.service';

/** Region-wide reach of the guide's place search (same cap as a driving route). */
export const GUIDE_SEARCH_RADIUS_METERS = 100_000;
const DAY_MS = 86_400_000;

export interface GuideRegion {
  id: string;
  name: { en: string; ar: string | null };
  timezone: string;
}

/** A publicly visible business (its nearest visible branch) as the guide knows it. Server-side data only. */
export interface GuidePlace {
  businessId: string;
  branchId: string;
  name: { en: string; ar: string | null };
  branchName: string;
  category: string;
  categories: string[];
  description: { en: string; ar: string | null };
  distanceMeters: number;
  location: GeoPoint;
  openNow: boolean;
  /** Plain-language opening status for the next 24 hours, in the region's local time. */
  hoursNext24h: string;
  priceFromMinor: number | null;
  products: RouteCandidate['products'];
  challengeIds: string[];
}

export interface GuidePlaceDetails extends GuidePlace {
  publicAddress: string | null;
  products: Array<RouteCandidate['products'][number] & { description: string }>;
  offers: string[];
  challenges: Array<{ id: string; title: string; titleAr: string | null }>;
}

/**
 * Read-only public data for the Liwa Guide. Visibility comes from the discovery projection (verified business,
 * active region and branch, valid stall dates), so the guide can only ever describe what a visitor can already see
 * on the map. Nothing here reads orders, customers, payments or private contact data.
 */
@Injectable()
export class GuideCatalog {
  constructor(
    private readonly db: Db,
    private readonly discovery: DiscoveryService,
    private readonly hours: OpeningHoursService,
    private readonly events: EventsService,
    private readonly challenges: ChallengesService,
    private readonly offers: OffersService,
    private readonly awards: AwardsService,
    private readonly seasons: SeasonsService,
  ) {}

  /** Verified competition results of the region (current, not withdrawn), best first. */
  async champions(regionId: string, category: string | null): Promise<AwardDto[]> {
    return this.awards.listPublic({ regionId, category: category ?? undefined, limit: 30 });
  }

  /** What can be booked ahead in the region right now (open or ready offers of verified businesses). */
  async bookAhead(regionId: string): Promise<SeasonOfferDto[]> {
    return (await this.seasons.listPublic({ regionId, limit: 20 })).filter((o) => o.bookable);
  }

  async region(regionId: string): Promise<GuideRegion | null> {
    const r = await this.db.maybeOne<{ id: string; name_en: string; name_ar: string | null; timezone: string }>(
      `SELECT id, name_en, name_ar, timezone FROM regions WHERE id = $1 AND status = 'ACTIVE'`,
      [regionId],
    );
    return r ? { id: r.id, name: { en: r.name_en, ar: r.name_ar }, timezone: r.timezone } : null;
  }

  /** Centre of the region's visible branches: the default reference point when the visitor shares no location. */
  async regionCentre(regionId: string): Promise<GeoPoint | null> {
    const r = await this.db.maybeOne<{ latitude: number | null; longitude: number | null }>(
      `SELECT ST_Y(c) AS latitude, ST_X(c) AS longitude FROM (
         SELECT ST_Centroid(ST_Collect(br.location::geometry)) AS c
           FROM branches br JOIN businesses b ON b.id = br.business_id AND b.status = 'VERIFIED'
          WHERE br.region_id = $1 AND br.status = 'ACTIVE') x`,
      [regionId],
    );
    if (!r || r.latitude === null || r.longitude === null) return null;
    return { latitude: Number(r.latitude), longitude: Number(r.longitude) };
  }

  /** Every visible business of the region (nearest visible branch), nearest first. */
  async places(region: GuideRegion, centre: GeoPoint, now: Date): Promise<GuidePlace[]> {
    const candidates = await this.discovery.findRouteCandidates({
      regionId: region.id,
      center: centre,
      radiusMeters: GUIDE_SEARCH_RADIUS_METERS,
      from: now,
      to: new Date(now.getTime() + DAY_MS),
    });
    const nearest = new Map<string, RouteCandidate>();
    for (const c of candidates) if (!nearest.has(c.businessId)) nearest.set(c.businessId, c);
    if (!nearest.size) return [];
    const ids = [...nearest.keys()];
    const details = await this.db.query<{
      id: string;
      name_ar: string | null;
      description_en: string;
      description_ar: string | null;
    }>(`SELECT id, name_ar, description_en, description_ar FROM businesses WHERE id = ANY($1::uuid[])`, [ids]);
    const byId = new Map(details.map((d) => [d.id, d]));
    const schedules = await this.hours.loadSchedules(
      [...nearest.values()].map((c) => c.branchId),
      { from: new Date(now.getTime() - DAY_MS), to: new Date(now.getTime() + DAY_MS) },
    );
    return [...nearest.values()].map((c) => {
      const d = byId.get(c.businessId);
      const schedule = schedules.get(c.branchId);
      const prices = c.products.map((p) => p.minPriceMinor);
      return {
        businessId: c.businessId,
        branchId: c.branchId,
        name: { en: c.businessName, ar: d?.name_ar ?? null },
        branchName: c.branchName,
        category: c.businessCategory,
        categories: [...new Set([c.businessCategory, ...c.products.map((p) => p.category)])],
        description: { en: d?.description_en ?? '', ar: d?.description_ar ?? null },
        distanceMeters: Math.round(c.distanceMeters),
        location: c.location,
        openNow: !!schedule && isOpenAt(schedule, now),
        hoursNext24h: schedule ? describeNext24h(schedule, now, region.timezone) : 'No opening hours published',
        priceFromMinor: prices.length ? Math.min(...prices) : null,
        products: c.products,
        challengeIds: c.challengeIds,
      };
    });
  }

  /** Storefront details of one visible place: products with descriptions, running offers and passport challenges. */
  async details(place: GuidePlace): Promise<GuidePlaceDetails> {
    const [branch, products, offers, challenges] = await Promise.all([
      this.db.maybeOne<{ public_address: string | null }>(`SELECT public_address FROM branches WHERE id = $1`, [place.branchId]),
      this.db.query<{ name_en: string; name_ar: string | null; category: string; description_en: string; min_price: string }>(
        `SELECT p.name_en, p.name_ar, p.category, p.description_en, min(v.price_minor) AS min_price
           FROM products p
           JOIN product_variants v ON v.product_id = p.id AND v.business_id = p.business_id AND v.active
          WHERE p.business_id = $1 AND p.status = 'ACTIVE' AND NOT p.moderation_hidden
          GROUP BY p.id ORDER BY min(v.price_minor), p.id LIMIT 15`,
        [place.businessId],
      ),
      this.offers.listPublic(place.businessId, { limit: 5 }),
      Promise.all(place.challengeIds.slice(0, 3).map((id) => this.challenges.getPublic(id).catch(() => null))),
    ]);
    return {
      ...place,
      publicAddress: branch?.public_address ?? null,
      products: products.map((p) => ({
        nameEn: p.name_en,
        nameAr: p.name_ar,
        category: p.category,
        minPriceMinor: Number(p.min_price),
        description: p.description_en,
      })),
      offers: offers.items.map((o) => o.title.en),
      challenges: challenges.filter((c) => c !== null).map((c) => ({ id: c.id, title: c.title.en, titleAr: c.title.ar ?? null })),
    };
  }

  /** Current and upcoming public events of the region (Return to Liwa). */
  async upcomingEvents(regionId: string, now: Date) {
    const page = await this.events.listPublic({ regionId, limit: 10 } as Parameters<EventsService['listPublic']>[0], now);
    return page.items;
  }

  /** Live passport challenges of the region. */
  async liveChallenges(regionId: string) {
    const page = await this.challenges.listPublic(regionId, { limit: 10 });
    return page.items;
  }
}

/**
 * "Open now until 21:00", "Opens today 16:00–21:00", "Opens tomorrow 09:00–21:00" or "Closed for the next 24 hours",
 * in the branch's own time zone (the region's when the branch has none). A closing time on a later local day says so.
 */
export function describeNext24h(schedule: BranchSchedule, now: Date, timezone: string): string {
  const tz = schedule.timezone || timezone;
  const windows = windowsBetween(schedule, now, new Date(now.getTime() + DAY_MS));
  const first = windows[0];
  if (!first) return 'Closed for the next 24 hours';
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const today = day(now);
  const when = (d: Date) => (day(d) === today ? 'today' : 'tomorrow');
  const closes = localTimeOf(first.closesAt, tz);
  if (first.opensAt <= now) return `Open now until ${closes}${day(first.closesAt) === today ? '' : ' tomorrow'}`;
  const closesLater = day(first.closesAt) === day(first.opensAt) ? '' : ' (next day)';
  return `Opens ${when(first.opensAt)} ${localTimeOf(first.opensAt, tz)}–${closes}${closesLater}`;
}
