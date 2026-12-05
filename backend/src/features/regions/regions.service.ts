import { Injectable } from '@nestjs/common';
import { Db } from '../../core/database/db';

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
