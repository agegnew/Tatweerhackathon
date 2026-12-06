import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry } from '../../core/privacy/personal-data.registry';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of the passport. Stamps are evidence derived from orders/visits (refund reversal depends on them),
 * so they are kept with the transaction records and stay linked to the anonymized account.
 */
@Injectable()
export class PassportPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'passport';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const stamps = await this.db.query(
      `SELECT s.id, s.program_id, p.name_en AS program_name, s.business_id, b.name_en AS business_name, s.order_id, s.kind, s.channel,
              s.assurance, s.status, s.awarded_at, s.reversed_at, s.reversal_reason
         FROM stamps s JOIN passport_programs p ON p.id = s.program_id LEFT JOIN businesses b ON b.id = s.business_id
        WHERE s.user_id = $1 ORDER BY s.awarded_at, s.id LIMIT 5000`,
      [userId],
    );
    return {
      stamps: stamps.map((s) => ({
        id: s.id,
        programId: s.program_id,
        programName: s.program_name,
        businessId: s.business_id,
        businessName: s.business_name,
        orderId: s.order_id,
        kind: s.kind,
        channel: s.channel,
        assurance: s.assurance,
        status: s.status,
        awardedAt: iso(s.awarded_at),
        reversedAt: iso(s.reversed_at),
        reversalReason: s.reversal_reason,
      })),
    };
  }
}
