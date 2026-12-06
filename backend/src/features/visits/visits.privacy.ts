import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of visits. Confirmed check-ins/attendances back visit stamps and are kept with them; unredeemed
 * visitor proofs (single-use QR tokens) are deleted on erase, and expired ones by the retention sweep.
 */
@Injectable()
export class VisitsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'visits';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const checkins = await this.db.query(
      `SELECT v.branch_id, br.name AS branch_name, b.name_en AS business_name, v.local_date, v.proof_kind, v.status, v.created_at
         FROM visit_checkins v JOIN branches br ON br.id = v.branch_id JOIN businesses b ON b.id = br.business_id
        WHERE v.user_id = $1 ORDER BY v.created_at, v.id`,
      [userId],
    );
    const experiences = await this.db.query(
      `SELECT a.business_id, b.name_en AS business_name, a.branch_id, a.experience_key, a.occurrence_key, a.created_at
         FROM experience_attendances a JOIN businesses b ON b.id = a.business_id
        WHERE a.user_id = $1 ORDER BY a.created_at, a.id`,
      [userId],
    );
    return {
      checkins: checkins.map((v) => ({
        branchId: v.branch_id,
        branchName: v.branch_name,
        businessName: v.business_name,
        localDate: v.local_date instanceof Date ? v.local_date.toISOString().slice(0, 10) : v.local_date,
        proofKind: v.proof_kind,
        status: v.status,
        at: iso(v.created_at),
      })),
      experiences: experiences.map((a) => ({
        businessId: a.business_id,
        businessName: a.business_name,
        branchId: a.branch_id,
        experience: a.experience_key,
        occurrence: a.occurrence_key,
        at: iso(a.created_at),
      })),
    };
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const proofs = await this.db.exec(`DELETE FROM visitor_proofs WHERE user_id = $1`, [userId]);
    const { n } = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM visit_checkins WHERE user_id = $1`, [userId]);
    return { visitorProofsDeleted: proofs.rowCount, checkinsRetained: n };
  }

  async sweep(): Promise<PrivacyCounts> {
    const r = await this.db.exec(
      `DELETE FROM visitor_proofs WHERE id IN (SELECT id FROM visitor_proofs WHERE expires_at < now() - interval '1 day' LIMIT 10000)`,
    );
    return { visitorProofsExpired: r.rowCount };
  }
}
