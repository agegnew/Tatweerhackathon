import { Injectable, Logger } from '@nestjs/common';
import { Db, Row } from '../database/db';
import { ConsumerRegistry } from './consumer-registry';
import { DomainEvent } from './outbox.types';

const LEASE_SECONDS = 60;
const MAX_ATTEMPTS = 10;

/**
 * At-least-once delivery with exactly-once business effects per consumer (consumer_inbox uniqueness +
 * domain constraints). Events are leased (available_at pushed forward) so a crashed worker's batch is
 * retried after the lease. Failures back off exponentially; after MAX_ATTEMPTS the event is DEAD_LETTER.
 */
@Injectable()
export class OutboxDispatcher {
  private readonly logger = new Logger('Outbox');

  constructor(
    private readonly db: Db,
    private readonly registry: ConsumerRegistry,
  ) {}

  /** Processes up to `batch` due events. Returns the number of events processed (published or retried). */
  async drainOnce(batch = 50): Promise<number> {
    const leased = await this.db.transaction(
      () =>
        this.db.query(
          `UPDATE outbox_events SET available_at = now() + make_interval(secs => $2), attempt_count = attempt_count + 1, updated_at = now()
            WHERE id IN (SELECT id FROM outbox_events WHERE status='PENDING' AND available_at <= now()
                          ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED)
          RETURNING *`,
          [batch, LEASE_SECONDS],
        ),
      { requiresNew: true },
    );
    leased.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    for (const row of leased) await this.deliver(row);
    return leased.length;
  }

  /** Drains until no due events remain (bounded). Used by tests, scripts and the worker loop. */
  async drainAll(maxRounds = 100): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxRounds; i++) {
      const n = await this.drainOnce();
      total += n;
      if (n === 0) break;
    }
    return total;
  }

  /** Operator replay of a dead-lettered event through an audited command, never by editing balances. */
  async requeue(eventId: string): Promise<boolean> {
    const r = await this.db.exec(
      `UPDATE outbox_events SET status='PENDING', available_at=now(), attempt_count=0, last_error_code=NULL, updated_at=now()
        WHERE id=$1 AND status='DEAD_LETTER'`,
      [eventId],
    );
    return r.rowCount > 0;
  }

  private async deliver(row: Row): Promise<void> {
    const event: DomainEvent = {
      eventId: row.id,
      type: row.event_type,
      occurredAt: new Date(row.created_at).toISOString(),
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      aggregateVersion: row.aggregate_version,
      schemaVersion: 1,
      payload: row.payload,
    };
    let failure: string | null = null;
    for (const consumer of this.registry.forType(event.type)) {
      try {
        await this.db.transaction(
          async () => {
            const fresh = await this.db.query(
              `INSERT INTO consumer_inbox(consumer_name, event_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id`,
              [consumer.name, event.eventId],
            );
            if (!fresh.length) return; // already processed by this consumer
            await consumer.handle(event);
          },
          { requiresNew: true },
        );
      } catch (err) {
        failure = `${consumer.name}: ${(err as Error)?.message ?? 'error'}`.slice(0, 300);
        this.logger.warn(`event ${event.type} ${event.eventId} failed in ${failure}`);
      }
    }
    if (!failure) {
      await this.db.exec(`UPDATE outbox_events SET status='PUBLISHED', published_at=now(), last_error_code=NULL, updated_at=now() WHERE id=$1`, [
        row.id,
      ]);
      return;
    }
    const dead = row.attempt_count >= MAX_ATTEMPTS;
    const backoffSeconds = Math.min(3600, 2 ** Math.min(row.attempt_count, 12));
    await this.db.exec(
      `UPDATE outbox_events SET status=$2, available_at = now() + make_interval(secs => $3), last_error_code=$4, updated_at=now() WHERE id=$1`,
      [row.id, dead ? 'DEAD_LETTER' : 'PENDING', backoffSeconds, failure],
    );
  }
}
