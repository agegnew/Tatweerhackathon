import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor } from '../../core/security/actor';
import { AccessService, isUuid } from '../memberships/access.service';
import { AwardInputDto, AwardsQueryDto } from './seasons.schemas';

type Localized = { en: string; ar?: string };

export interface AwardDto {
  id: string;
  businessId: string;
  business: { name: Localized };
  competition: Localized;
  category: Localized;
  place: number;
  seasonYear: number;
  sourceUrl: string | null;
  validUntil: string;
  /** Admin views only. */
  revokedAt?: string | null;
}

const TODAY = `(now() AT TIME ZONE 'Asia/Dubai')::date`;
const SELECT = `a.*, to_char(a.valid_until, 'YYYY-MM-DD') AS vu, b.name_en AS b_name_en, b.name_ar AS b_name_ar`;

function loc(en: string, ar: string | null | undefined): Localized {
  return ar ? { en, ar } : { en };
}

/**
 * Champion's harvest (0660): official date competition results become a verified badge on the farm's page. Only the
 * region's community admin (region.businesses.verify) enters or withdraws a result, always with an audit entry; a
 * farm can never create or edit its own. An award covers one farm, one category and one season, and it expires
 * (by default at the end of the following year, when the next festival has crowned new champions).
 */
@Injectable()
export class AwardsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async listPublic(q: AwardsQueryDto): Promise<AwardDto[]> {
    const rows = await this.db.query(
      `SELECT ${SELECT} FROM farm_awards a JOIN businesses b ON b.id = a.business_id
        WHERE a.revoked_at IS NULL AND a.valid_until >= ${TODAY} AND b.status = 'VERIFIED'
          AND ($1::uuid IS NULL OR a.region_id = $1) AND ($2::text IS NULL OR lower(a.category_en) = lower($2) OR a.category_ar = $2)
        ORDER BY a.season_year DESC, a.place, a.category_en LIMIT $3`,
      [q.regionId ?? null, q.category ?? null, q.limit],
    );
    return rows.map((r) => this.dto(r));
  }

  async listForBusiness(businessId: string): Promise<AwardDto[]> {
    if (!isUuid(businessId)) throw Errors.notFound('Business not found');
    const rows = await this.db.query(
      `SELECT ${SELECT} FROM farm_awards a JOIN businesses b ON b.id = a.business_id
        WHERE a.business_id = $1 AND a.revoked_at IS NULL AND a.valid_until >= ${TODAY} AND b.status = 'VERIFIED'
        ORDER BY a.season_year DESC, a.place`,
      [businessId],
    );
    return rows.map((r) => this.dto(r));
  }

  /** A current award of this business (for a champion offer), or null. */
  async activeOf(businessId: string, awardId: string): Promise<AwardDto | null> {
    const row = await this.db.maybeOne(
      `SELECT ${SELECT} FROM farm_awards a JOIN businesses b ON b.id = a.business_id
        WHERE a.id = $1 AND a.business_id = $2 AND a.revoked_at IS NULL AND a.valid_until >= ${TODAY}`,
      [awardId, businessId],
    );
    return row ? this.dto(row) : null;
  }

  /** Awards linked from offers. A withdrawn or expired award is left out, so its badge disappears everywhere. */
  async byIds(ids: string[]): Promise<Map<string, AwardDto>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.query(
      `SELECT ${SELECT} FROM farm_awards a JOIN businesses b ON b.id = a.business_id
        WHERE a.id = ANY($1::uuid[]) AND a.revoked_at IS NULL AND a.valid_until >= ${TODAY}`,
      [ids],
    );
    return new Map(rows.map((r) => [r.id as string, this.dto(r)]));
  }

  async listRegion(actor: Actor, regionId: string): Promise<AwardDto[]> {
    await this.access.requireRegion(actor, regionId, 'region.businesses.verify');
    const rows = await this.db.query(
      `SELECT ${SELECT} FROM farm_awards a JOIN businesses b ON b.id = a.business_id
        WHERE a.region_id = $1 ORDER BY (a.revoked_at IS NOT NULL), a.season_year DESC, a.category_en, a.place LIMIT 200`,
      [regionId],
    );
    return rows.map((r) => this.dto(r, true));
  }

  async create(actor: Actor, regionId: string, input: AwardInputDto): Promise<AwardDto> {
    const access = await this.access.requireRegion(actor, regionId, 'region.businesses.verify');
    const business = await this.db.maybeOne(`SELECT id, status FROM businesses WHERE id = $1 AND region_id = $2`, [input.businessId, regionId]);
    if (!business) throw Errors.unprocessable('BUSINESS_NOT_IN_REGION', 'Choose a farm of this region', [{ field: 'businessId' }]);
    if (business.status !== 'VERIFIED') throw Errors.unprocessable('BUSINESS_NOT_VERIFIED', 'Only verified farms can carry a badge', [{ field: 'businessId' }]);
    const validUntil = input.validUntil ?? `${input.seasonYear + 1}-12-31`;
    const id = await this.db.transaction(async () => {
      const dup = await this.db.maybeOne(
        `SELECT id FROM farm_awards WHERE business_id = $1 AND lower(competition_en) = lower($2) AND lower(category_en) = lower($3)
            AND season_year = $4 AND revoked_at IS NULL`,
        [input.businessId, input.competition.en, input.category.en, input.seasonYear],
      );
      if (dup) throw Errors.conflict('AWARD_EXISTS', 'This result is already entered');
      const row = await this.db.one(
        `INSERT INTO farm_awards(region_id, business_id, competition_en, competition_ar, category_en, category_ar, place, season_year,
                                 source_url, valid_until, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          regionId,
          input.businessId,
          input.competition.en,
          input.competition.ar ?? null,
          input.category.en,
          input.category.ar ?? null,
          input.place,
          input.seasonYear,
          input.sourceUrl ?? null,
          validUntil,
          access.userId,
        ],
      );
      await this.audit.record({
        action: 'farm_award.created',
        resourceType: 'farm_award',
        resourceId: row.id,
        actorUserId: access.userId,
        businessId: input.businessId,
        regionId,
        detail: { competition: input.competition.en, category: input.category.en, place: input.place, seasonYear: input.seasonYear },
      });
      return row.id as string;
    });
    const row = await this.db.one(`SELECT ${SELECT} FROM farm_awards a JOIN businesses b ON b.id = a.business_id WHERE a.id = $1`, [id]);
    return this.dto(row, true);
  }

  /** Withdraw a result (entered by mistake, or overturned). Champion offers linked to it lose the badge at once. */
  async revoke(actor: Actor, regionId: string, awardId: string): Promise<AwardDto> {
    const access = await this.access.requireRegion(actor, regionId, 'region.businesses.verify');
    await this.db.transaction(async () => {
      const row = isUuid(awardId) ? await this.db.maybeOne(`SELECT * FROM farm_awards WHERE id = $1 AND region_id = $2 FOR UPDATE`, [awardId, regionId]) : null;
      if (!row) throw Errors.notFound('Award not found');
      if (row.revoked_at) return;
      await this.db.exec(`UPDATE farm_awards SET revoked_at = now(), revoked_by_user_id = $2 WHERE id = $1`, [awardId, access.userId]);
      // Open champion offers built on this award stop taking bookings; existing bookings stay as they are.
      await this.db.exec(`UPDATE season_offers SET status = 'PAUSED', updated_at = now() WHERE award_id = $1 AND status = 'OPEN'`, [awardId]);
      await this.audit.record({
        action: 'farm_award.revoked',
        resourceType: 'farm_award',
        resourceId: awardId,
        actorUserId: access.userId,
        businessId: row.business_id,
        regionId,
        detail: { category: row.category_en, place: row.place, seasonYear: row.season_year },
      });
    });
    const row = await this.db.one(`SELECT ${SELECT} FROM farm_awards a JOIN businesses b ON b.id = a.business_id WHERE a.id = $1`, [awardId]);
    return this.dto(row, true);
  }

  private dto(r: Row, admin = false): AwardDto {
    const dto: AwardDto = {
      id: r.id,
      businessId: r.business_id,
      business: { name: loc(r.b_name_en, r.b_name_ar) },
      competition: loc(r.competition_en, r.competition_ar),
      category: loc(r.category_en, r.category_ar),
      place: r.place,
      seasonYear: r.season_year,
      sourceUrl: r.source_url ?? null,
      validUntil: r.vu,
    };
    if (admin) dto.revokedAt = r.revoked_at ? new Date(r.revoked_at).toISOString() : null;
    return dto;
  }
}
