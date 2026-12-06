import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { isUuid } from '../memberships/access.service';

export interface RegionDto {
  id: string;
  slug: string;
  name: { en: string; ar?: string };
  timezone: string;
  currency: 'AED';
  passportProgramId?: string;
}

/** Regions own administrative scope and the IANA timezone used for local-day rules (BR-003). */
@Injectable()
export class RegionsService {
  constructor(private readonly db: Db) {}

  async listActive(): Promise<RegionDto[]> {
    const rows = await this.db.query(
      `SELECT r.*, (SELECT p.id FROM passport_programs p WHERE p.region_id = r.id AND p.active
                     ORDER BY p.created_at LIMIT 1) AS passport_program_id
         FROM regions r WHERE r.status = 'ACTIVE' ORDER BY r.name_en, r.id`,
    );
    return rows.map(toRegionDto);
  }

  async timezoneOf(regionId: string): Promise<string> {
    const row = await this.db.maybeOne<{ timezone: string }>(`SELECT timezone FROM regions WHERE id = $1`, [regionId]);
    return row?.timezone ?? 'Asia/Dubai';
  }

  /**
   * createRegion (platform authority; authorization and audit are the caller's). The timezone must be an IANA zone
   * PostgreSQL knows, because local-day rules run `AT TIME ZONE regions.timezone` (400 otherwise); the slug is unique
   * (409 SLUG_UNAVAILABLE). Runs in the caller's transaction when there is one.
   */
  async create(input: RegionInput): Promise<RegionDto> {
    const tz = await this.db.maybeOne(`SELECT 1 FROM pg_timezone_names WHERE name = $1`, [input.timezone]);
    if (!tz) throw Errors.validation('Unknown timezone', [{ field: 'timezone', code: 'unknown_timezone' }]);
    const row = await this.db.maybeOne(
      `INSERT INTO regions(slug, name_en, name_ar, timezone, currency) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (slug) DO NOTHING RETURNING *`,
      [input.slug, input.name.en, input.name.ar || null, input.timezone, input.currency],
    );
    if (!row) throw Errors.conflict('SLUG_UNAVAILABLE', 'A region with this slug already exists');
    return toRegionDto(row);
  }

  /** True when the region exists (any status). */
  async exists(regionId: string): Promise<boolean> {
    if (!isUuid(regionId)) return false;
    return !!(await this.db.maybeOne(`SELECT 1 FROM regions WHERE id = $1`, [regionId]));
  }
}

export interface RegionInput {
  slug: string;
  name: { en: string; ar?: string };
  timezone: string;
  currency: 'AED';
}

export function toRegionDto(r: Record<string, unknown>): RegionDto {
  const dto: RegionDto = {
    id: r.id as string,
    slug: r.slug as string,
    name: r.name_ar ? { en: r.name_en as string, ar: r.name_ar as string } : { en: r.name_en as string },
    timezone: r.timezone as string,
    currency: 'AED',
  };
  if (r.passport_program_id) dto.passportProgramId = r.passport_program_id as string;
  return dto;
}
