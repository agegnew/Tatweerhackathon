import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { encodeCursor } from '../../core/http/pagination';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Channel, CURSOR_AT, PageInput, parseTimeCursor, Purpose, purposeOf, Sender, senderColumn, senderId } from './model';
import { UnsubscribeTokens } from './unsubscribe-token';

/** OpenAPI #Consent. `granted` is the current state (false after a withdrawal). */
export interface ConsentDto {
  id: string;
  businessId?: string;
  regionId?: string;
  channel: Channel;
  purpose: Purpose;
  granted: boolean;
  policyVersion: string;
  source: string;
  changedAt: string;
}

export interface SetConsentInput {
  businessId?: string;
  regionId?: string;
  channel: Channel;
  purpose: Purpose;
  granted: boolean;
  policyVersion: string;
  source: string;
}

export type ConsentSource = string;

/**
 * Communication consent (BE-026, BR-040, 14-SECURITY §8). Consent is explicit per sender (exactly one business
 * OR one region), channel and purpose, carries the wording/policy version and source, and is changed ONLY by:
 * the customer (`set`), a signed unsubscribe link (`unsubscribeWithToken`) or provider unsubscribe feedback.
 * Signup, purchase, review, follow and receipt claim never call into this service.
 *
 * Every grant/withdrawal appends a `consent_events` row (append-only, enforced by trigger) and publishes
 * `consent.changed`. A withdrawal immediately suppresses that sender's queued marketing for the user; the
 * delivery worker also re-checks current consent per recipient at send time.
 */
@Injectable()
export class ConsentsService {
  constructor(
    private readonly db: Db,
    private readonly outbox: OutboxService,
    private readonly tokens: UnsubscribeTokens,
  ) {}

  async list(userId: string, page: PageInput): Promise<{ items: ConsentDto[]; nextCursor: string | null }> {
    const cursor = parseTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT c.*, ${CURSOR_AT('c.created_at')} AS cursor_at FROM communication_consents c
        WHERE c.user_id = $1 AND ($2::timestamptz IS NULL OR (c.created_at, c.id) < ($2::timestamptz, $3::uuid))
        ORDER BY c.created_at DESC, c.id DESC LIMIT $4`,
      [userId, cursor?.at ?? null, cursor?.id ?? null, page.limit + 1],
    );
    const items = rows.slice(0, page.limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > page.limit && last ? encodeCursor({ k: last.cursor_at, id: last.id }) : null;
    return { items: items.map(toConsentDto), nextCursor };
  }

  /** Customer sets one explicit choice. Granting requires a public sender; withdrawing is always possible. */
  async set(userId: string, input: SetConsentInput): Promise<ConsentDto> {
    const sender: Sender =
      input.purpose === 'MERCHANT_MARKETING'
        ? { kind: 'BUSINESS', businessId: input.businessId! }
        : { kind: 'REGION', regionId: input.regionId! };
    return this.db.transaction(async () => {
      await this.assertSender(sender, input.granted);
      let row = await this.lockCurrent(userId, sender, input.channel);
      if (!row) {
        const col = senderColumn(sender);
        row = await this.db.maybeOne(
          `INSERT INTO communication_consents(user_id, ${col}, channel, purpose, granted, policy_version, source, changed_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7, now()) ON CONFLICT DO NOTHING RETURNING *`,
          [userId, senderId(sender), input.channel, input.purpose, input.granted, input.policyVersion, input.source],
        );
        if (row) {
          await this.recordChange(row);
          return toConsentDto(row);
        }
        // A concurrent request created it first: apply this choice on top of it.
        row = await this.lockCurrent(userId, sender, input.channel);
        if (!row) throw new Error('consent row vanished during upsert');
      }
      const changed = row.granted !== input.granted || (input.granted && row.policy_version !== input.policyVersion);
      if (!changed) return toConsentDto(row);
      const updated = await this.applyChange(row, input.granted, input.policyVersion, input.source);
      return toConsentDto(updated);
    });
  }

  /** Signed-token unsubscribe without login. Safe repeat: an already-withdrawn consent is left unchanged. */
  async unsubscribeWithToken(token: string): Promise<void> {
    const { consentId, userId } = this.tokens.verify(token);
    await this.db.transaction(async () => {
      const row = await this.db.maybeOne(`SELECT * FROM communication_consents WHERE id = $1 AND user_id = $2 FOR UPDATE`, [
        consentId,
        userId,
      ]);
      if (!row) throw Errors.notFound('This unsubscribe link is not valid');
      if (row.granted) await this.applyChange(row, false, row.policy_version, 'UNSUBSCRIBE_LINK');
    });
  }

  /** Withdraw one sender/channel consent on behalf of a provider unsubscribe (list-unsubscribe) callback. */
  async withdraw(userId: string, sender: Sender, channel: Channel, source: ConsentSource): Promise<boolean> {
    return this.db.transaction(async () => {
      const row = await this.lockCurrent(userId, sender, channel);
      if (!row || !row.granted) return false;
      await this.applyChange(row, false, row.policy_version, source);
      return true;
    });
  }

  /** Current granted consent id for exactly this sender/channel, or null. Used at send time. */
  async currentGrant(userId: string, sender: Sender, channel: Channel): Promise<string | null> {
    const col = senderColumn(sender);
    const row = await this.db.maybeOne<{ id: string }>(
      `SELECT id FROM communication_consents
        WHERE user_id = $1 AND ${col} = $2 AND channel = $3 AND purpose = $4 AND granted`,
      [userId, senderId(sender), channel, purposeOf(sender)],
    );
    return row?.id ?? null;
  }

  unsubscribeToken(consentId: string, userId: string): string {
    return this.tokens.issue(consentId, userId);
  }

  private async assertSender(sender: Sender, granting: boolean): Promise<void> {
    if (sender.kind === 'BUSINESS') {
      const b = await this.db.maybeOne<{ status: string }>(`SELECT status FROM businesses WHERE id = $1`, [sender.businessId]);
      // Opting in requires a public (verified) merchant; withdrawing works whatever its current status.
      if (!b || (granting && b.status !== 'VERIFIED')) throw Errors.notFound('Business not found');
    } else {
      const r = await this.db.maybeOne<{ status: string }>(`SELECT status FROM regions WHERE id = $1`, [sender.regionId]);
      if (!r || (granting && r.status !== 'ACTIVE')) throw Errors.notFound('Region not found');
    }
  }

  private lockCurrent(userId: string, sender: Sender, channel: Channel): Promise<Row | null> {
    const col = senderColumn(sender);
    return this.db.maybeOne(
      `SELECT * FROM communication_consents
        WHERE user_id = $1 AND ${col} = $2 AND channel = $3 AND purpose = $4 FOR UPDATE`,
      [userId, senderId(sender), channel, purposeOf(sender)],
    );
  }

  private async applyChange(row: Row, granted: boolean, policyVersion: string, source: string): Promise<Row> {
    const updated = await this.db.one(
      `UPDATE communication_consents SET granted = $2, policy_version = $3, source = $4, changed_at = now(), updated_at = now()
        WHERE id = $1 RETURNING *`,
      [row.id, granted, policyVersion, source],
    );
    await this.recordChange(updated);
    return updated;
  }

  /** Evidence + event + immediate suppression of queued marketing on withdrawal (same transaction). */
  private async recordChange(row: Row): Promise<void> {
    await this.db.exec(`INSERT INTO consent_events(consent_id, granted, policy_version, source) VALUES ($1,$2,$3,$4)`, [
      row.id,
      row.granted,
      row.policy_version,
      row.source,
    ]);
    const { n } = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM consent_events WHERE consent_id = $1`, [row.id]);
    const payload: Record<string, unknown> = {
      userId: row.user_id,
      channel: row.channel,
      purpose: row.purpose,
      status: row.granted ? 'GRANTED' : 'WITHDRAWN',
    };
    if (row.business_id) payload.businessId = row.business_id;
    if (row.region_id) payload.regionId = row.region_id;
    await this.outbox.publish({ type: 'consent.changed', aggregateType: 'consent', aggregateId: row.id, aggregateVersion: n, payload });
    if (!row.granted) {
      const col = row.business_id ? 'business_id' : 'region_id';
      await this.db.exec(
        `UPDATE notifications SET status = 'SUPPRESSED', last_error_code = 'CONSENT_WITHDRAWN', next_attempt_at = NULL, updated_at = now()
          WHERE user_id = $1 AND kind = 'MARKETING' AND status = 'QUEUED' AND channel = $2 AND ${col} = $3`,
        [row.user_id, row.channel, row.business_id ?? row.region_id],
      );
    }
  }
}

export function toConsentDto(r: Row): ConsentDto {
  const dto: ConsentDto = {
    id: r.id,
    channel: r.channel,
    purpose: r.purpose,
    granted: r.granted,
    policyVersion: r.policy_version,
    source: r.source,
    changedAt: new Date(r.changed_at).toISOString(),
  };
  if (r.business_id) dto.businessId = r.business_id;
  if (r.region_id) dto.regionId = r.region_id;
  return dto;
}
