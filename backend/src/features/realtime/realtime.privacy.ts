import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

/** BE-036: outstanding realtime tickets of the account are destroyed when deletion is requested. */
@Injectable()
export class RealtimePrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'realtime';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async restrict(userId: string): Promise<PrivacyCounts> {
    const r = await this.db.exec(`DELETE FROM realtime_tickets WHERE user_id = $1`, [userId]);
    return { ticketsDeleted: r.rowCount };
  }
}
