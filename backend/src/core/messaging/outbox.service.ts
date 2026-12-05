import { Injectable } from '@nestjs/common';
import { Db } from '../database/db';
import { PublishInput } from './outbox.types';
import { OutboxSignal } from './outbox.signal';

/**
 * Transactional outbox writer (BE-014). `publish` MUST run inside the same transaction as the state
 * change it describes, so an uncommitted change emits no effective event and a committed one cannot lose it.
 */
@Injectable()
export class OutboxService {
  constructor(
    private readonly db: Db,
    private readonly signal: OutboxSignal,
  ) {}

  async publish(input: PublishInput): Promise<string> {
    if (!this.db.inTransaction()) throw new Error(`Outbox publish of ${input.type} must run inside a transaction`);
    const row = await this.db.one<{ id: string }>(
      `INSERT INTO outbox_events(event_type, aggregate_type, aggregate_id, aggregate_version, payload)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [input.type, input.aggregateType, input.aggregateId, input.aggregateVersion ?? 1, JSON.stringify(input.payload)],
    );
    this.db.afterCommit(() => this.signal.notify());
    return row.id;
  }
}
