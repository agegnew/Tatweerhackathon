import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';
import {
  BranchSchedule,
  isOpenAt,
  isOpenThroughout,
  OpenWindow,
  openWindowsForDate,
  parseExceptionIntervals,
  windowsBetween,
} from './opening-hours';
import { isLocalDate, toHhMm } from './time-zone';

const DAY_MS = 86_400_000;
const MAX_BRANCHES_PER_LOAD = 500;

/**
 * Opening-hours evaluation for branches (exported for reuse by checkout, visits, events, routes).
 * Read-only projection: loads branches/branch_hours/branch_exceptions owned by the businesses feature and
 * never writes them. Respects branch timezone, overnight intervals (closes_next_day), local-date exceptions
 * (closures and override intervals) and temporary-stall validity windows. It does not check business
 * verification; public visibility is DiscoveryService's job.
 */
@Injectable()
export class OpeningHoursService {
  constructor(private readonly db: Db) {}

  /**
   * Loads schedules for up to 500 branches. Exceptions are loaded for local dates in
   * [from - 2 days, to + 2 days] (UTC-date bounds widened to cover any timezone).
   */
  async loadSchedules(branchIds: string[], range: { from: Date; to: Date }): Promise<Map<string, BranchSchedule>> {
    const ids = [...new Set(branchIds)].slice(0, MAX_BRANCHES_PER_LOAD);
    const out = new Map<string, BranchSchedule>();
    if (!ids.length) return out;
    const branches = await this.db.query(
      `SELECT id, timezone, status, kind, valid_from, valid_until FROM branches WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    for (const b of branches) {
      out.set(b.id, {
        branchId: b.id,
        timezone: b.timezone,
        status: b.status,
        kind: b.kind,
        validFrom: b.valid_from ? new Date(b.valid_from) : null,
        validUntil: b.valid_until ? new Date(b.valid_until) : null,
        hours: [],
        exceptions: [],
      });
    }
    const hours = await this.db.query(
      `SELECT branch_id, weekday, opens_local::text AS opens_local, closes_local::text AS closes_local, closes_next_day
         FROM branch_hours WHERE branch_id = ANY($1::uuid[]) ORDER BY branch_id, weekday, opens_local`,
      [ids],
    );
    for (const h of hours) {
      out.get(h.branch_id)?.hours.push({
        weekday: Number(h.weekday),
        opensLocal: toHhMm(h.opens_local),
        closesLocal: toHhMm(h.closes_local),
        closesNextDay: h.closes_next_day === true,
      });
    }
    const fromDate = new Date(range.from.getTime() - 2 * DAY_MS).toISOString().slice(0, 10);
    const toDate = new Date(range.to.getTime() + 2 * DAY_MS).toISOString().slice(0, 10);
    const exceptions = await this.db.query(
      `SELECT branch_id, local_date::text AS local_date, closed, intervals FROM branch_exceptions
        WHERE branch_id = ANY($1::uuid[]) AND local_date BETWEEN $2::date AND $3::date`,
      [ids, fromDate, toDate],
    );
    for (const e of exceptions) {
      out.get(e.branch_id)?.exceptions.push({
        localDate: e.local_date,
        closed: e.closed === true,
        intervals: parseExceptionIntervals(e.intervals),
      });
    }
    return out;
  }

  async loadSchedule(branchId: string, range: { from: Date; to: Date }): Promise<BranchSchedule | null> {
    return (await this.loadSchedules([branchId], range)).get(branchId) ?? null;
  }

  /** Whether the branch is open at `instant`. Unknown branch → false. */
  async isOpenAt(branchId: string, instant: Date): Promise<boolean> {
    const schedule = await this.loadSchedule(branchId, { from: instant, to: instant });
    return !!schedule && isOpenAt(schedule, instant);
  }

  /** Whether the branch stays open for the whole interval [from, to]. */
  async isOpenThroughout(branchId: string, from: Date, to: Date): Promise<boolean> {
    const schedule = await this.loadSchedule(branchId, { from, to });
    return !!schedule && isOpenThroughout(schedule, from, to);
  }

  /** Open windows starting on the branch-local date 'YYYY-MM-DD' (UTC instants). */
  async openWindows(branchId: string, localDate: string): Promise<OpenWindow[]> {
    if (!isLocalDate(localDate)) return [];
    const noonUtc = new Date(`${localDate}T12:00:00Z`);
    const schedule = await this.loadSchedule(branchId, { from: noonUtc, to: noonUtc });
    return schedule ? openWindowsForDate(schedule, localDate) : [];
  }

  /** Merged open windows overlapping [from, to). */
  async windowsBetween(branchId: string, from: Date, to: Date): Promise<OpenWindow[]> {
    const schedule = await this.loadSchedule(branchId, { from, to });
    return schedule ? windowsBetween(schedule, from, to) : [];
  }
}
