import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { ErrorDetail, Errors } from '../../core/http/errors';
import { assertVersion } from '../../core/http/etag';
import { decodeCursor, encodeCursor } from '../../core/http/pagination';
import { Actor } from '../../core/security/actor';
import { AccessService, BusinessAccess } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { BranchDto, branchSelect, hhmm, toBranchDto } from './business.dto';
import { DateException, DayInterval, isValidTimezone, localParts, validateDayIntervals, validateWeeklyHours, WeeklyInterval } from './hours';

export interface BranchInput {
  name: string;
  kind: 'PERMANENT' | 'TEMPORARY' | 'PICKUP';
  publicAddress: string;
  coordinates: { latitude: number; longitude: number };
  timezone: string;
  validFrom?: string;
  validUntil?: string;
  hours: WeeklyInterval[];
  status?: 'ACTIVE' | 'HIDDEN' | 'CLOSED';
}

export interface BranchExceptionInput {
  localDate: string;
  closed: boolean;
  intervals: DayInterval[];
  reason?: string;
}

/** OpenAPI `BranchException`: a closure or override of one branch-local date ("special day"). */
export interface BranchExceptionDto {
  id: string;
  branchId: string;
  localDate: string;
  closed: boolean;
  intervals: DayInterval[];
  reason?: string;
  updatedAt: string;
}

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toExceptionDto(r: Row): BranchExceptionDto {
  const intervals = Array.isArray(r.intervals) ? (r.intervals as DayInterval[]) : [];
  const dto: BranchExceptionDto = {
    id: r.id,
    branchId: r.branch_id,
    localDate: String(r.local_date).slice(0, 10),
    closed: r.closed === true,
    intervals: intervals.map((i) => ({ opensLocal: hhmm(i.opensLocal), closesLocal: hhmm(i.closesLocal), closesNextDay: i.closesNextDay === true })),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
  if (r.reason) dto.reason = r.reason;
  return dto;
}

/** Location changes are refused only once the business is archived (suspended merchants keep pickup obligations). */
function assertBusinessMutable(access: BusinessAccess): void {
  if (access.businessStatus === 'ARCHIVED') throw Errors.conflict('BUSINESS_NOT_EDITABLE', 'An archived business cannot change its locations');
}

/**
 * Branches, weekly hours and local-date exceptions (BE-005, BR-010). Public listing shows only ACTIVE
 * branches inside their validity window of VERIFIED businesses; management views show every branch the
 * member's branch scope covers. Temporary stalls must declare an explicit active window. Region is always
 * the business's region, never client input. Changes are versioned (If-Match) and audited.
 */
@Injectable()
export class BranchesService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private validate(input: BranchInput, opts: { creating: boolean }): { validFrom: Date | null; validUntil: Date | null } {
    const details: ErrorDetail[] = [];
    if (!isValidTimezone(input.timezone)) details.push({ field: 'timezone', code: 'invalid_timezone', message: 'Unknown IANA timezone' });
    details.push(...validateWeeklyHours(input.hours));
    const validFrom = input.validFrom ? new Date(input.validFrom) : null;
    const validUntil = input.validUntil ? new Date(input.validUntil) : null;
    if (input.kind === 'TEMPORARY' && (!validFrom || !validUntil)) {
      details.push({ field: 'validUntil', code: 'temporary_window_required', message: 'A temporary stall requires validFrom and validUntil' });
    }
    if (validFrom && validUntil && validUntil.getTime() <= validFrom.getTime()) {
      details.push({ field: 'validUntil', code: 'invalid_window', message: 'validUntil must be after validFrom' });
    }
    if (details.length) throw Errors.validation('Branch details are invalid', details);
    if (opts.creating && validUntil && validUntil.getTime() <= Date.now()) {
      throw Errors.unprocessable('INVALID_VALIDITY_WINDOW', 'A new branch cannot end in the past');
    }
    return { validFrom, validUntil };
  }

  private async hydrate(rows: Row[]): Promise<BranchDto[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const hours = await this.db.query(
      `SELECT branch_id, weekday, opens_local::text AS opens_local, closes_local::text AS closes_local, closes_next_day
         FROM branch_hours WHERE branch_id = ANY($1::uuid[]) ORDER BY weekday, opens_local`,
      [ids],
    );
    // Only exceptions around "today" matter for isOpenNow; ±2 days covers every timezone offset.
    const exceptions = await this.db.query(
      `SELECT branch_id, local_date, closed, intervals FROM branch_exceptions
        WHERE branch_id = ANY($1::uuid[]) AND local_date BETWEEN current_date - 2 AND current_date + 2`,
      [ids],
    );
    const now = new Date();
    return rows.map((r) =>
      toBranchDto(
        r,
        hours
          .filter((h) => h.branch_id === r.id)
          .map((h) => ({ weekday: h.weekday, opensLocal: hhmm(h.opens_local), closesLocal: hhmm(h.closes_local), closesNextDay: h.closes_next_day })),
        exceptions
          .filter((e) => e.branch_id === r.id)
          .map((e): DateException => ({ localDate: e.local_date, closed: e.closed, intervals: e.intervals ?? [] })),
        now,
      ),
    );
  }

  async loadDto(branchId: string): Promise<BranchDto> {
    const row = await this.db.one(`${branchSelect()} WHERE br.id = $1`, [branchId]);
    return (await this.hydrate([row]))[0];
  }

  /** listBranches: public, VERIFIED business only, ACTIVE and currently valid branches. */
  async listPublic(businessId: string, page: { cursor?: string; limit: number }) {
    const biz = await this.db.maybeOne(`SELECT id FROM businesses WHERE id = $1 AND status = 'VERIFIED'`, [businessId]);
    if (!biz) throw Errors.notFound('Business not found');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `${branchSelect(`${cursorAtSql('br.created_at')} AS cursor_at`)}
        WHERE br.business_id = $1 AND br.status = 'ACTIVE'
          AND (br.valid_from IS NULL OR br.valid_from <= now()) AND (br.valid_until IS NULL OR br.valid_until > now())
          AND ($2::timestamptz IS NULL OR (br.created_at, br.id) > ($2::timestamptz, $3::uuid))
        ORDER BY br.created_at, br.id LIMIT $4`,
      [businessId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return { items: await this.hydrate(items), nextCursor };
  }

  /** Every branch of a business in any status, oldest first (bounded): region staff review. Callers authorize first. */
  async listAllForBusiness(businessId: string, limit = 100): Promise<BranchDto[]> {
    const rows = await this.db.query(`${branchSelect()} WHERE br.business_id = $1 ORDER BY br.created_at, br.id LIMIT $2`, [businessId, limit]);
    return this.hydrate(rows);
  }

  /** listManagedBranches: every status, limited to the member's branch scope. */
  async listManaged(actor: Actor, businessId: string, page: { cursor?: string; limit: number }) {
    const access = await this.access.requireBusiness(actor, businessId, 'branches.read');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `${branchSelect(`${cursorAtSql('br.created_at')} AS cursor_at`)}
        WHERE br.business_id = $1 AND ($5::boolean OR br.id = ANY($6::uuid[]))
          AND ($2::timestamptz IS NULL OR (br.created_at, br.id) > ($2::timestamptz, $3::uuid))
        ORDER BY br.created_at, br.id LIMIT $4`,
      [businessId, after?.at ?? null, after?.id ?? null, page.limit + 1, access.allBranches, access.branchIds],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return { items: await this.hydrate(items), nextCursor };
  }

  private async replaceHours(branchId: string, hours: WeeklyInterval[]): Promise<void> {
    await this.db.exec(`DELETE FROM branch_hours WHERE branch_id = $1`, [branchId]);
    if (!hours.length) return;
    await this.db.exec(
      `INSERT INTO branch_hours(branch_id, weekday, opens_local, closes_local, closes_next_day)
       SELECT $1, w, o, c, n FROM unnest($2::smallint[], $3::time[], $4::time[], $5::boolean[]) AS t(w, o, c, n)`,
      [branchId, hours.map((h) => h.weekday), hours.map((h) => h.opensLocal), hours.map((h) => h.closesLocal), hours.map((h) => h.closesNextDay)],
    );
  }

  async create(actor: Actor, businessId: string, input: BranchInput): Promise<BranchDto> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'branches.write');
      if (!access.allBranches) throw Errors.forbidden('A branch-restricted member cannot create new branches');
      assertBusinessMutable(access);
      const { validFrom, validUntil } = this.validate(input, { creating: true });
      const row = await this.db.one<{ id: string }>(
        `INSERT INTO branches(business_id, region_id, name, kind, public_address, location, timezone, valid_from, valid_until, status)
         VALUES ($1,$2,$3,$4,$5, ST_SetSRID(ST_MakePoint($6,$7),4326)::geography, $8,$9,$10,$11) RETURNING id`,
        [
          businessId,
          access.regionId,
          input.name,
          input.kind,
          input.publicAddress,
          input.coordinates.longitude,
          input.coordinates.latitude,
          input.timezone,
          validFrom,
          validUntil,
          input.status ?? 'ACTIVE',
        ],
      );
      await this.replaceHours(row.id, input.hours);
      await this.audit.record({
        action: 'branch.created',
        resourceType: 'branch',
        resourceId: row.id,
        businessId,
        regionId: access.regionId,
        detail: { kind: input.kind, status: input.status ?? 'ACTIVE', hours: input.hours.length },
      });
      return this.loadDto(row.id);
    });
  }

  /** Replaces branch details and weekly hours under an If-Match version guard. */
  async update(actor: Actor, businessId: string, branchId: string, expectedVersion: number, input: BranchInput): Promise<BranchDto> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'branches.write', { branchId });
      assertBusinessMutable(access);
      const current = await this.db.one(
        `SELECT id, version, kind, status, timezone, valid_from, valid_until FROM branches WHERE id = $1 AND business_id = $2 FOR UPDATE`,
        [branchId, businessId],
      );
      assertVersion(expectedVersion, current.version);
      const { validFrom, validUntil } = this.validate(input, { creating: false });
      await this.db.exec(
        `UPDATE branches SET name=$3, kind=$4, public_address=$5, location=ST_SetSRID(ST_MakePoint($6,$7),4326)::geography,
                timezone=$8, valid_from=$9, valid_until=$10, status=$11, version = version + 1, updated_at = now()
          WHERE id = $1 AND business_id = $2`,
        [
          branchId,
          businessId,
          input.name,
          input.kind,
          input.publicAddress,
          input.coordinates.longitude,
          input.coordinates.latitude,
          input.timezone,
          validFrom,
          validUntil,
          input.status ?? current.status,
        ],
      );
      await this.replaceHours(branchId, input.hours);
      await this.audit.record({
        action: 'branch.updated',
        resourceType: 'branch',
        resourceId: branchId,
        businessId,
        regionId: access.regionId,
        detail: {
          fromVersion: current.version,
          before: { kind: current.kind, status: current.status, timezone: current.timezone },
          after: { kind: input.kind, status: input.status ?? current.status, timezone: input.timezone, hours: input.hours.length },
        },
      });
      return this.loadDto(branchId);
    });
  }

  /**
   * listBranchExceptions — `branches.read` for that branch. Special days from `from` (default: today in the branch
   * timezone) onwards, soonest first, keyset-paginated by local date. Past dates are history and are not listed unless
   * `from` asks for them.
   */
  async listExceptions(
    actor: Actor,
    businessId: string,
    branchId: string,
    query: { from?: string; cursor?: string; limit: number },
  ): Promise<{ items: BranchExceptionDto[]; nextCursor: string | null }> {
    await this.access.requireBusiness(actor, businessId, 'branches.read', { branchId });
    const branch = await this.db.one(`SELECT timezone FROM branches WHERE id = $1 AND business_id = $2`, [branchId, businessId]);
    const from = query.from ?? localParts(new Date(), branch.timezone).date;
    const cursor = decodeCursor(query.cursor);
    if (cursor && (typeof cursor.k !== 'string' || !LOCAL_DATE_RE.test(cursor.k) || !UUID_RE.test(cursor.id))) {
      throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    }
    const rows = await this.db.query(
      `SELECT id, branch_id, local_date::text AS local_date, closed, intervals, reason, updated_at FROM branch_exceptions
        WHERE branch_id = $1 AND local_date >= $2::date
          AND ($3::date IS NULL OR (local_date, id) > ($3::date, $4::uuid))
        ORDER BY local_date, id LIMIT $5`,
      [branchId, from, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1],
    );
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > query.limit && last ? encodeCursor({ k: String(last.local_date).slice(0, 10), id: last.id }) : null;
    return { items: items.map(toExceptionDto), nextCursor };
  }

  /**
   * removeBranchException — `branches.write` for that branch. Deletes the special day of one local date so the weekly
   * hours apply again. Only today or a future local date can be removed (past days are history); audited.
   */
  async removeException(actor: Actor, businessId: string, branchId: string, localDate: string): Promise<{ accepted: true; reference: string }> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'branches.write', { branchId });
      assertBusinessMutable(access);
      const branch = await this.db.one(`SELECT id, timezone FROM branches WHERE id = $1 AND business_id = $2 FOR UPDATE`, [branchId, businessId]);
      const today = localParts(new Date(), branch.timezone).date;
      if (localDate < today) throw Errors.unprocessable('DATE_IN_PAST', 'Only special days from today onwards can be removed');
      const removed = await this.db.maybeOne(
        `DELETE FROM branch_exceptions WHERE branch_id = $1 AND local_date = $2::date
         RETURNING id, closed, jsonb_array_length(intervals) AS interval_count, reason`,
        [branchId, localDate],
      );
      if (!removed) throw Errors.notFound('There is no special day on that date');
      await this.audit.record({
        action: 'branch.exception.removed',
        resourceType: 'branch',
        resourceId: branchId,
        businessId,
        regionId: access.regionId,
        reason: removed.reason ?? null,
        detail: { localDate, closed: removed.closed, intervals: Number(removed.interval_count ?? 0) },
      });
      return { accepted: true as const, reference: removed.id as string };
    });
  }

  /** Sets (replaces) the closure or override intervals of one local date in the branch timezone. */
  async setException(actor: Actor, businessId: string, branchId: string, input: BranchExceptionInput): Promise<{ accepted: true; reference: string }> {
    return this.db.transaction(async () => {
      const access = await this.access.requireBusiness(actor, businessId, 'branches.write', { branchId });
      assertBusinessMutable(access);
      const branch = await this.db.one(`SELECT id, timezone FROM branches WHERE id = $1 AND business_id = $2 FOR UPDATE`, [branchId, businessId]);
      const details: ErrorDetail[] = [];
      if (input.closed && input.intervals.length) {
        details.push({ field: 'intervals', code: 'closed_with_intervals', message: 'A closed date cannot have open intervals' });
      }
      if (!input.closed && !input.intervals.length) {
        details.push({ field: 'intervals', code: 'intervals_required', message: 'An open override needs at least one interval' });
      }
      details.push(...validateDayIntervals(input.intervals));
      if (details.length) throw Errors.validation('Exception details are invalid', details);
      const today = localParts(new Date(), branch.timezone).date;
      if (input.localDate < today) throw Errors.unprocessable('DATE_IN_PAST', 'Exceptions can only be set for today or a future local date');

      const row = await this.db.one<{ id: string }>(
        `INSERT INTO branch_exceptions(branch_id, local_date, closed, intervals, reason) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (branch_id, local_date)
           DO UPDATE SET closed = EXCLUDED.closed, intervals = EXCLUDED.intervals, reason = EXCLUDED.reason, updated_at = now()
         RETURNING id`,
        [branchId, input.localDate, input.closed, JSON.stringify(input.intervals), input.reason ?? null],
      );
      await this.audit.record({
        action: 'branch.exception.set',
        resourceType: 'branch',
        resourceId: branchId,
        businessId,
        regionId: access.regionId,
        reason: input.reason ?? null,
        detail: { localDate: input.localDate, closed: input.closed, intervals: input.intervals.length },
      });
      return { accepted: true as const, reference: row.id };
    });
  }
}
