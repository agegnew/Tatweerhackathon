import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { assertVersion } from '../../core/http/etag';
import { Errors } from '../../core/http/errors';
import { decodeCursor, paginate } from '../../core/http/pagination';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { Actor } from '../../core/security/actor';
import { BusinessesService } from '../businesses/businesses.service';
import { CURSOR_INSTANT_RE, cursorInstantSql, localized, LocalizedTextDto, PageQueryDto } from '../live-liwa/content.schemas';
import { AccessService, BusinessAccess, isUuid } from '../memberships/access.service';
import { EventInputDto, EventStatus, ListEventsQueryDto } from './events.schemas';

/** OpenAPI Event (additionalProperties: false — the version travels in the ETag header only). */
export interface EventDto {
  id: string;
  regionId: string;
  businessId?: string;
  branchId?: string;
  title: LocalizedTextDto;
  description: LocalizedTextDto;
  startsAt: string;
  endsAt: string;
  priceMinor?: number;
  bookingUrl?: string;
  status: EventStatus;
  publicAddress?: string;
  coordinates?: { latitude: number; longitude: number };
}

export interface Versioned<T> {
  data: T;
  version: number;
}

/** Bounded descriptive data kept in `events.details` (jsonb). `description` is the English text. */
interface EventDetails {
  description: string;
  descriptionAr?: string;
  priceMinor?: number;
  bookingUrl?: string;
  publicAddress?: string;
  coordinates?: { latitude: number; longitude: number };
}

type Organizer = { kind: 'BUSINESS'; access: BusinessAccess } | { kind: 'REGION'; regionId: string; userId: string };

/**
 * Return to Liwa events (BE-028). Owns `events`. Two organizers:
 * - a business (`events.write`/`events.read`, business-scoped: non-members 404, branch-restricted members only
 *   for their branches), publication requires a VERIFIED business (BR-008);
 * - the regional community team (`region.events.manage`, region-scoped: an unassigned region is 404), every
 *   regional change is audited. A regional event may feature a business/branch of the same region only.
 * Neither organizer can see or edit the other's events through management routes.
 *
 * Lifecycle: DRAFT → PUBLISHED → CANCELLED (terminal); PUBLISHED becomes ENDED when its end passes (computed
 * on read, persisted by the `events.mark-ended` job). A published event is never silently withdrawn to DRAFT:
 * it is cancelled, and stays readable by id with status CANCELLED so saved links are accurately labeled.
 * Publication requires an eligible branch (ACTIVE, of the event's business, open until the event starts) or
 * an explicit public address with coordinates, and an end in the future. A listing is information only: it
 * is never a reservation, ticket or booking (bookingUrl is an external link).
 *
 * Public reads (listEvents/getEvent) are a read-only projection over regions/businesses (guide §3.2):
 * PUBLISHED (or, by id, CANCELLED/ENDED after having been public), not moderation-hidden, ACTIVE region and,
 * when a business is attached, a VERIFIED business — so suspension removes its events on the next request.
 */
@Injectable()
export class EventsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly businesses: BusinessesService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------------------------------------ public

  /** listEvents — public; current and upcoming events only, soonest first. */
  async listPublic(query: ListEventsQueryDto, now = new Date()): Promise<{ items: EventDto[]; nextCursor: string | null }> {
    const cursor = instantCursor(query.cursor);
    const lowerBound = query.from && query.from.getTime() > now.getTime() ? query.from : now;
    const rows = await this.db.query<Row & { id: string; sort_key: string }>(
      `SELECT e.*, ${cursorInstantSql('e.starts_at')} AS sort_key
         FROM events e
         JOIN regions r ON r.id = e.region_id AND r.status = 'ACTIVE'
         LEFT JOIN businesses b ON b.id = e.business_id
        WHERE e.status = 'PUBLISHED' AND NOT e.moderation_hidden AND e.published_at IS NOT NULL
          AND e.ends_at > $1
          AND (e.business_id IS NULL OR (b.status = 'VERIFIED' AND b.region_id = e.region_id))
          AND ($2::uuid IS NULL OR e.region_id = $2::uuid)
          AND ($3::timestamptz IS NULL OR (e.starts_at, e.id) > ($3::timestamptz, $4::uuid))
        ORDER BY e.starts_at, e.id
        LIMIT $5`,
      [lowerBound, query.regionId ?? null, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1],
    );
    const page = paginate(rows, query.limit, (r) => r.sort_key);
    return { items: page.items.map((r) => toEventDto(r, now)), nextCursor: page.nextCursor };
  }

  /** getEvent — public; a once-public event stays readable when cancelled or over, accurately labeled. */
  async getPublic(eventId: string, now = new Date()): Promise<EventDto> {
    if (!isUuid(eventId)) throw Errors.notFound('Event not found');
    const row = await this.db.maybeOne(
      `SELECT e.* FROM events e
         JOIN regions r ON r.id = e.region_id AND r.status = 'ACTIVE'
         LEFT JOIN businesses b ON b.id = e.business_id
        WHERE e.id = $1 AND e.status IN ('PUBLISHED','CANCELLED','ENDED') AND e.published_at IS NOT NULL
          AND NOT e.moderation_hidden
          AND (e.business_id IS NULL OR (b.status = 'VERIFIED' AND b.region_id = e.region_id))`,
      [eventId],
    );
    if (!row) throw Errors.notFound('Event not found');
    return toEventDto(row, now);
  }

  // ------------------------------------------------------------------------------------------------ merchant

  /** listManagedEvents — `events.read`; the business's own events in every status. */
  async listMerchant(actor: Actor, businessId: string, query: PageQueryDto) {
    const access = await this.access.requireBusiness(actor, businessId, 'events.read');
    return this.listManaged(`e.organizer = 'BUSINESS' AND e.business_id = $1`, access.businessId, query);
  }

  /** createMerchantEvent — `events.write`; DRAFT by default, PUBLISHED when complete and the business is verified. */
  async createMerchant(actor: Actor, businessId: string, input: EventInputDto): Promise<Versioned<EventDto>> {
    const access = await this.access.requireBusiness(actor, businessId, 'events.write');
    this.assertBodyBusiness(input, access.businessId);
    if (input.branchId) await this.access.requireBranchInScope(access, input.branchId);
    return this.db.transaction(() =>
      this.insert({ kind: 'BUSINESS', access }, { regionId: access.regionId, businessId: access.businessId, branchId: input.branchId ?? null }, input),
    );
  }

  /** updateMerchantEvent — `events.write`; update, publish a draft or cancel; optional If-Match (412 when stale). */
  async updateMerchant(
    actor: Actor,
    businessId: string,
    eventId: string,
    expectedVersion: number | undefined,
    input: EventInputDto,
  ): Promise<Versioned<EventDto>> {
    const access = await this.access.requireBusiness(actor, businessId, 'events.write');
    if (!isUuid(eventId)) throw Errors.notFound('Event not found');
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne(
        `SELECT * FROM events WHERE id = $1 AND organizer = 'BUSINESS' AND business_id = $2 FOR UPDATE`,
        [eventId, access.businessId],
      );
      if (!row) throw Errors.notFound('Event not found');
      if (row.branch_id && !this.access.coversBranch(access, row.branch_id)) {
        throw Errors.forbidden('Your membership does not cover this event’s branch');
      }
      assertVersion(expectedVersion, row.version);
      this.assertBodyBusiness(input, access.businessId);
      if (input.branchId) await this.access.requireBranchInScope(access, input.branchId);
      return this.applyUpdate({ kind: 'BUSINESS', access }, row, { regionId: access.regionId, businessId: access.businessId, branchId: input.branchId ?? null }, input);
    });
  }

  // ------------------------------------------------------------------------------------------------ regional

  /** listManagedRegionalEvents — `region.events.manage`; the region's own (REGION-organized) events. */
  async listRegional(actor: Actor, regionId: string, query: PageQueryDto) {
    const access = await this.access.requireRegion(actor, regionId, 'region.events.manage');
    return this.listManaged(`e.organizer = 'REGION' AND e.region_id = $1`, access.regionId, query);
  }

  /** createRegionalEvent — `region.events.manage`; audited. */
  async createRegional(actor: Actor, regionId: string, input: EventInputDto): Promise<Versioned<EventDto>> {
    const access = await this.access.requireRegion(actor, regionId, 'region.events.manage');
    return this.db.transaction(async () => {
      const scope = await this.regionalScope(access.regionId, input);
      return this.insert({ kind: 'REGION', regionId: access.regionId, userId: access.userId }, scope, input);
    });
  }

  /** updateRegionalEvent — `region.events.manage`; only the region's own events; audited. */
  async updateRegional(
    actor: Actor,
    regionId: string,
    eventId: string,
    expectedVersion: number | undefined,
    input: EventInputDto,
  ): Promise<Versioned<EventDto>> {
    const access = await this.access.requireRegion(actor, regionId, 'region.events.manage');
    if (!isUuid(eventId)) throw Errors.notFound('Event not found');
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne(`SELECT * FROM events WHERE id = $1 AND organizer = 'REGION' AND region_id = $2 FOR UPDATE`, [
        eventId,
        access.regionId,
      ]);
      if (!row) throw Errors.notFound('Event not found');
      assertVersion(expectedVersion, row.version);
      const scope = await this.regionalScope(access.regionId, input);
      return this.applyUpdate({ kind: 'REGION', regionId: access.regionId, userId: access.userId }, row, scope, input);
    });
  }

  // ------------------------------------------------------------------------------------------------ async inputs

  /** `moderation.decided` consumer (resourceType EVENT): ordered HIDE/RESTORE overlay; DISMISS changes nothing. */
  async applyModerationDecision(event: DomainEvent): Promise<void> {
    const p = event.payload as { reportId?: unknown; resourceType?: unknown; resourceId?: unknown; decision?: unknown; regionId?: unknown; reason?: unknown };
    if (p.resourceType !== 'EVENT' || !isUuid(p.resourceId) || !isUuid(p.regionId)) return;
    const decision = typeof p.decision === 'string' ? p.decision.trim().toUpperCase() : '';
    const decidedAt = event.occurredAt;
    if (decision === 'HIDE') {
      const reason =
        typeof p.reason === 'string' && p.reason.trim()
          ? p.reason.trim().slice(0, 2000)
          : `Hidden by moderation decision${isUuid(p.reportId) ? ` (report ${p.reportId})` : ''}`;
      await this.db.exec(
        `UPDATE events SET moderation_hidden = true, moderation_reason = $3, moderated_at = $4::timestamptz, updated_at = now()
          WHERE id = $1 AND region_id = $2 AND (moderated_at IS NULL OR moderated_at < $4::timestamptz)`,
        [p.resourceId, p.regionId, reason, decidedAt],
      );
    } else if (decision === 'RESTORE') {
      await this.db.exec(
        `UPDATE events SET moderation_hidden = false, moderation_reason = NULL, moderated_at = $3::timestamptz, updated_at = now()
          WHERE id = $1 AND region_id = $2 AND (moderated_at IS NULL OR moderated_at < $3::timestamptz)`,
        [p.resourceId, p.regionId, decidedAt],
      );
    }
  }

  /** `events.mark-ended` job: persists ENDED for published events that are over (bounded batch). */
  async markEndedEvents(): Promise<number> {
    const res = await this.db.exec(
      `UPDATE events SET status = 'ENDED', version = version + 1, updated_at = now()
        WHERE id IN (SELECT id FROM events WHERE status = 'PUBLISHED' AND ends_at <= now()
                      ORDER BY ends_at, id LIMIT 500 FOR UPDATE SKIP LOCKED)`,
    );
    return res.rowCount;
  }

  // ------------------------------------------------------------------------------------------------ internals

  private async listManaged(scopeSql: string, scopeId: string, query: PageQueryDto): Promise<{ items: EventDto[]; nextCursor: string | null }> {
    const cursor = instantCursor(query.cursor);
    const rows = await this.db.query<Row & { id: string; sort_key: string }>(
      `SELECT e.*, ${cursorInstantSql('e.created_at')} AS sort_key FROM events e
        WHERE ${scopeSql}
          AND ($2::timestamptz IS NULL OR (e.created_at, e.id) < ($2::timestamptz, $3::uuid))
        ORDER BY e.created_at DESC, e.id DESC LIMIT $4`,
      [scopeId, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1],
    );
    const page = paginate(rows, query.limit, (r) => r.sort_key);
    const now = new Date();
    return { items: page.items.map((r) => toEventDto(r, now)), nextCursor: page.nextCursor };
  }

  private assertBodyBusiness(input: EventInputDto, businessId: string): void {
    if (input.businessId && input.businessId !== businessId) {
      throw Errors.validation('businessId must be the business in the path', [{ field: 'businessId', code: 'custom', message: 'Must match the path business' }]);
    }
  }

  /**
   * Regional events may feature a business and/or branch of the same region only. A branch implies its
   * business. Read-only checks: BusinessesService for business membership of the region, branches by id.
   */
  private async regionalScope(regionId: string, input: EventInputDto): Promise<{ regionId: string; businessId: string | null; branchId: string | null }> {
    let businessId = input.businessId ?? null;
    if (input.branchId) {
      const branch = await this.db.maybeOne<{ business_id: string; region_id: string }>(
        `SELECT business_id, region_id FROM branches WHERE id = $1`,
        [input.branchId],
      );
      if (!branch || branch.region_id !== regionId || (businessId && branch.business_id !== businessId)) {
        throw Errors.unprocessable('BRANCH_NOT_ELIGIBLE', 'The branch must be in this region (and belong to the given business)', [{ field: 'branchId' }]);
      }
      businessId = branch.business_id;
    }
    if (businessId && !(await this.businesses.isInRegion(businessId, regionId))) {
      throw Errors.unprocessable('BUSINESS_NOT_IN_REGION', 'A regional event can only feature a business of this region', [{ field: 'businessId' }]);
    }
    return { regionId, businessId, branchId: input.branchId ?? null };
  }

  private async insert(
    organizer: Organizer,
    scope: { regionId: string; businessId: string | null; branchId: string | null },
    input: EventInputDto,
  ): Promise<Versioned<EventDto>> {
    const status = input.status ?? 'DRAFT';
    if (status !== 'DRAFT' && status !== 'PUBLISHED') {
      throw Errors.unprocessable('INVALID_STATUS_TRANSITION', 'A new event starts as DRAFT or PUBLISHED', [{ field: 'status' }]);
    }
    if (status === 'PUBLISHED') await this.assertPublishable(organizer, scope, input, new Date());
    const createdBy = organizer.kind === 'BUSINESS' ? organizer.access.userId : organizer.userId;
    const row = await this.db.one(
      `INSERT INTO events(region_id, business_id, branch_id, created_by, organizer, title_en, title_ar, details, starts_at, ends_at,
                          status, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, CASE WHEN $11 = 'PUBLISHED' THEN now() END) RETURNING *`,
      [
        scope.regionId,
        scope.businessId,
        scope.branchId,
        createdBy,
        organizer.kind,
        input.title.en,
        input.title.ar || null,
        JSON.stringify(detailsOf(input)),
        input.startsAt,
        input.endsAt,
        status,
      ],
    );
    await this.recordAudit(organizer, organizer.kind === 'REGION' ? 'event.regional.created' : 'event.created', row, null, status);
    return { data: toEventDto(row, new Date()), version: row.version };
  }

  private async applyUpdate(
    organizer: Organizer,
    row: Row,
    scope: { regionId: string; businessId: string | null; branchId: string | null },
    input: EventInputDto,
  ): Promise<Versioned<EventDto>> {
    const now = new Date();
    const current = lifecycleStatus(row, now);
    if (current === 'CANCELLED' || current === 'ENDED') {
      throw Errors.conflict('EVENT_NOT_EDITABLE', current === 'CANCELLED' ? 'A cancelled event cannot be changed' : 'An event that is over is kept as history');
    }
    const next: EventStatus = input.status ?? current;
    if (next === 'ENDED') {
      throw Errors.unprocessable('INVALID_STATUS_TRANSITION', 'ENDED is set automatically when the event is over; cancel it instead', [{ field: 'status' }]);
    }
    if (current === 'PUBLISHED' && next === 'DRAFT') {
      throw Errors.unprocessable('INVALID_STATUS_TRANSITION', 'A published event cannot return to draft; cancel it instead', [{ field: 'status' }]);
    }
    if (next === 'PUBLISHED') await this.assertPublishable(organizer, scope, input, now);
    const updated = await this.db.one(
      `UPDATE events SET business_id = $2, branch_id = $3, title_en = $4, title_ar = $5, details = $6, starts_at = $7, ends_at = $8,
              status = $9,
              published_at = CASE WHEN $9 = 'PUBLISHED' THEN COALESCE(published_at, now()) ELSE published_at END,
              cancelled_at = CASE WHEN $9 = 'CANCELLED' THEN now() END,
              version = version + 1, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [
        row.id,
        scope.businessId,
        scope.branchId,
        input.title.en,
        input.title.ar || null,
        JSON.stringify(detailsOf(input)),
        input.startsAt,
        input.endsAt,
        next,
      ],
    );
    const scheduleChanged =
      (row.starts_at as Date).getTime() !== input.startsAt.getTime() || (row.ends_at as Date).getTime() !== input.endsAt.getTime();
    if (organizer.kind === 'REGION' || next !== current || (current === 'PUBLISHED' && scheduleChanged)) {
      await this.recordAudit(organizer, organizer.kind === 'REGION' ? 'event.regional.updated' : 'event.updated', updated, current, next, {
        scheduleChanged,
      });
    }
    return { data: toEventDto(updated, now), version: updated.version };
  }

  /**
   * Publication gate: not already over; the organizer may publish (verified business / active region; a
   * featured business must be verified); an eligible branch or an explicit public address with coordinates.
   */
  private async assertPublishable(
    organizer: Organizer,
    scope: { regionId: string; businessId: string | null; branchId: string | null },
    input: EventInputDto,
    now: Date,
  ): Promise<void> {
    if (input.endsAt.getTime() <= now.getTime()) {
      throw Errors.unprocessable('EVENT_ALREADY_ENDED', 'An event that is already over cannot be published', [{ field: 'endsAt' }]);
    }
    if (organizer.kind === 'BUSINESS') {
      this.access.requireOperational(organizer.access);
    } else {
      const region = await this.db.maybeOne(`SELECT 1 FROM regions WHERE id = $1 AND status = 'ACTIVE'`, [scope.regionId]);
      if (!region) throw Errors.unprocessable('REGION_NOT_ACTIVE', 'Events can only be published in an active region');
      if (scope.businessId && !(await this.businesses.findPublicBusiness(scope.businessId))) {
        throw Errors.unprocessable('BUSINESS_NOT_OPERATIONAL', 'A featured business must be verified and active', [{ field: 'businessId' }]);
      }
    }
    if (scope.branchId) {
      // Read-only eligibility check of the branch (businesses feature owns branches).
      const branch = await this.db.maybeOne(
        `SELECT 1 FROM branches WHERE id = $1 AND business_id = $2 AND region_id = $3 AND status = 'ACTIVE'
            AND (valid_until IS NULL OR valid_until > $4)`,
        [scope.branchId, scope.businessId, scope.regionId, input.startsAt],
      );
      if (!branch) throw Errors.unprocessable('BRANCH_NOT_AVAILABLE', 'The branch is not an active public location for this event', [{ field: 'branchId' }]);
    } else if (!input.publicAddress || !input.coordinates) {
      throw Errors.unprocessable('EVENT_LOCATION_REQUIRED', 'A published event needs a branch or a public address with coordinates', [
        { field: input.publicAddress ? 'coordinates' : 'publicAddress' },
      ]);
    }
  }

  private async recordAudit(
    organizer: Organizer,
    action: string,
    row: Row,
    fromStatus: string | null,
    toStatus: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.audit.record({
      action,
      resourceType: 'event',
      resourceId: row.id,
      actorUserId: organizer.kind === 'BUSINESS' ? organizer.access.userId : organizer.userId,
      businessId: row.business_id ?? null,
      regionId: row.region_id,
      detail: { organizer: organizer.kind, fromStatus, toStatus, startsAt: (row.starts_at as Date).toISOString(), endsAt: (row.ends_at as Date).toISOString(), ...extra },
    });
  }
}

/** Stored status with ENDED computed for a published event that is over. */
function lifecycleStatus(row: Row, now: Date): EventStatus {
  if (row.status === 'PUBLISHED' && (row.ends_at as Date).getTime() <= now.getTime()) return 'ENDED';
  return row.status as EventStatus;
}

function detailsOf(input: EventInputDto): EventDetails {
  const d: EventDetails = { description: input.description.en };
  if (input.description.ar) d.descriptionAr = input.description.ar;
  if (input.priceMinor !== undefined) d.priceMinor = input.priceMinor;
  if (input.bookingUrl) d.bookingUrl = input.bookingUrl;
  if (input.publicAddress) d.publicAddress = input.publicAddress;
  if (input.coordinates) d.coordinates = { latitude: input.coordinates.latitude, longitude: input.coordinates.longitude };
  return d;
}

export function toEventDto(row: Row, now: Date): EventDto {
  const d = (row.details ?? {}) as Partial<EventDetails>;
  const dto: EventDto = {
    id: row.id,
    regionId: row.region_id,
    title: localized(row.title_en, row.title_ar),
    description: localized(typeof d.description === 'string' && d.description ? d.description : row.title_en, d.descriptionAr),
    startsAt: (row.starts_at as Date).toISOString(),
    endsAt: (row.ends_at as Date).toISOString(),
    status: lifecycleStatus(row, now),
  };
  if (row.business_id) dto.businessId = row.business_id;
  if (row.branch_id) dto.branchId = row.branch_id;
  if (typeof d.priceMinor === 'number') dto.priceMinor = d.priceMinor;
  if (typeof d.bookingUrl === 'string') dto.bookingUrl = d.bookingUrl;
  if (typeof d.publicAddress === 'string') dto.publicAddress = d.publicAddress;
  if (d.coordinates && typeof d.coordinates.latitude === 'number' && typeof d.coordinates.longitude === 'number') {
    dto.coordinates = { latitude: d.coordinates.latitude, longitude: d.coordinates.longitude };
  }
  return dto;
}

function instantCursor(raw: string | undefined) {
  const cursor = decodeCursor(raw);
  if (cursor && (typeof cursor.k !== 'string' || !CURSOR_INSTANT_RE.test(cursor.k) || !isUuid(cursor.id))) {
    throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
  }
  return cursor;
}
