import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry } from '../../core/privacy/personal-data.registry';

/** BE-036: a checkout with a payment in flight for this payer blocks deletion until it resolves. */
@Injectable()
export class AirpayPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'checkouts';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async deletionBlockers(userId: string): Promise<string[]> {
    const pending = await this.db.maybeOne(`SELECT 1 FROM checkouts WHERE payer_user_id = $1 AND status = 'PAYMENT_PENDING' LIMIT 1`, [userId]);
    return pending ? ['PAYMENT_IN_PROGRESS'] : [];
  }
}
