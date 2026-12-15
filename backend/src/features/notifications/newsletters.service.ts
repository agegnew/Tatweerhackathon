import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { encodeCursor } from '../../core/http/pagination';
import { Actor } from '../../core/security/actor';
import { AccessService } from '../memberships/access.service';
import { audienceQuery } from './audience';
import { Audience, Channel, CURSOR_AT, NewsletterStatus, PageInput, parseTimeCursor, Sender, senderColumn, senderId } from './model';

/** OpenAPI #Newsletter. `eligibleRecipientCount` is an aggregate only — recipient identities are never exposed. */
export interface NewsletterDto {
  id: string;
  channel: Channel;
  subject: string;
  body: string;
  audience: Audience;
  sendAt?: string;
  status: NewsletterStatus;
  eligibleRecipientCount: number;
  /**
   * B11: delivery outcomes so far — delivered, failed after bounded retries, and suppressed (consent withdrawn, opted
   * out or no destination). Present once sending started (SENDING, SENT, CANCELLED); absent while DRAFT or SCHEDULED
   * (nothing was sent). A SENT newsletter may still show failures: it is never claimed delivered to everyone.
   */
  delivery?: NewsletterDeliveryDto;
}

export interface NewsletterDeliveryDto {
  sent: number;
  failed: number;
  suppressed: number;
}

export interface NewsletterInput {
  channel: Channel;
  subject: string;
  body: string;
  audience: Audience;
  sendAt?: string;
}

const MAX_SCHEDULE_AHEAD_MS = 366 * 86400_000;

/**
 * Merchant and regional newsletters (BE-027, UF-015). Lifecycle: DRAFT → SCHEDULED → SENDING → SENT, or
 * CANCELLED before completion. Sending never exports contacts: the sender sees its own consented-audience
 * COUNT and status only, scoped by `business_id`/`region_id` after AccessService authorization. The delivery
 * worker (NotificationDeliveryService) materializes one delivery per recipient per newsletter and re-checks
 * current consent and suppression per recipient immediately before dispatch.
 */
@Injectable()
export class NewslettersService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async createForBusiness(actor: Actor, businessId: string, input: NewsletterInput): Promise<NewsletterDto> {
    const a = await this.access.requireBusiness(actor, businessId, 'marketing.manage');
    this.access.requireOperational(a);
    return this.create({ kind: 'BUSINESS', businessId: a.businessId }, a.userId, input);
  }

  async sendForBusiness(actor: Actor, businessId: string, newsletterId: string): Promise<NewsletterDto> {
    const a = await this.access.requireBusiness(actor, businessId, 'marketing.send');
    this.access.requireOperational(a);
    return this.schedule({ kind: 'BUSINESS', businessId: a.businessId }, newsletterId);
  }

  async cancelForBusiness(actor: Actor, businessId: string, newsletterId: string): Promise<NewsletterDto> {
    const a = await this.access.requireBusiness(actor, businessId, 'marketing.manage');
    return this.cancel({ kind: 'BUSINESS', businessId: a.businessId }, newsletterId);
  }

  async listForBusiness(actor: Actor, businessId: string, page: PageInput) {
    const a = await this.access.requireBusiness(actor, businessId, 'marketing.manage');
    return this.list({ kind: 'BUSINESS', businessId: a.businessId }, page);
  }

  async createForRegion(actor: Actor, regionId: string, input: NewsletterInput): Promise<NewsletterDto> {
    const a = await this.access.requireRegion(actor, regionId, 'region.marketing.manage');
    return this.create({ kind: 'REGION', regionId: a.regionId }, a.userId, input);
  }

  async sendForRegion(actor: Actor, regionId: string, newsletterId: string): Promise<NewsletterDto> {
    const a = await this.access.requireRegion(actor, regionId, 'region.marketing.send');
    return this.schedule({ kind: 'REGION', regionId: a.regionId }, newsletterId);
  }

  async cancelForRegion(actor: Actor, regionId: string, newsletterId: string): Promise<NewsletterDto> {
    const a = await this.access.requireRegion(actor, regionId, 'region.marketing.manage');
    return this.cancel({ kind: 'REGION', regionId: a.regionId }, newsletterId);
  }

  async listForRegion(actor: Actor, regionId: string, page: PageInput) {
    const a = await this.access.requireRegion(actor, regionId, 'region.marketing.manage');
    return this.list({ kind: 'REGION', regionId: a.regionId }, page);
  }

  /** Current consented, reachable, unsuppressed audience size for a sender/channel/audience. */
  async eligibleCount(sender: Sender, channel: Channel, audience: Audience): Promise<number> {
    const q = audienceQuery(sender, channel, audience);
    const row = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM (${q.sql}) a`, q.params);
    return row.n;
  }

  private async create(sender: Sender, userId: string, input: NewsletterInput): Promise<NewsletterDto> {
    let sendAt: Date | null = null;
    if (input.sendAt) {
      sendAt = new Date(input.sendAt);
      if (sendAt.getTime() > Date.now() + MAX_SCHEDULE_AHEAD_MS) {
        throw Errors.validation('sendAt is too far in the future', [{ field: 'sendAt', code: 'too_far' }]);
      }
    }
    const col = senderColumn(sender);
    const row = await this.db.one(
      `INSERT INTO notification_campaigns(${col}, created_by, channel, subject, content, audience_rules, status, send_at)
       VALUES ($1,$2,$3,$4,$5,$6,'DRAFT',$7) RETURNING *`,
      [
        senderId(sender),
        userId,
        input.channel,
        input.subject,
        JSON.stringify({ body: input.body }),
        JSON.stringify({ audience: input.audience }),
        sendAt,
      ],
    );
    return this.toDto(row, sender);
  }

  private async schedule(sender: Sender, newsletterId: string): Promise<NewsletterDto> {
    return this.db.transaction(async () => {
      const row = await this.lockScoped(sender, newsletterId);
      if (row.status !== 'DRAFT') {
        throw Errors.conflict('INVALID_STATE', `Only a draft newsletter can be sent (current status ${row.status})`);
      }
      const count = await this.eligibleCount(sender, row.channel, row.audience_rules.audience);
      if (count === 0) {
        throw Errors.unprocessable('EMPTY_AUDIENCE', 'No recipient has currently consented to this sender, channel and audience');
      }
      const updated = await this.db.one(
        `UPDATE notification_campaigns
            SET status = 'SCHEDULED', send_at = GREATEST(COALESCE(send_at, now()), now()), updated_at = now()
          WHERE id = $1 RETURNING *`,
        [row.id],
      );
      await this.audit.record({
        action: 'newsletter.scheduled',
        resourceType: 'notification_campaign',
        resourceId: row.id,
        businessId: row.business_id,
        regionId: row.region_id,
        detail: { channel: row.channel, audience: row.audience_rules.audience, eligibleRecipientCount: count },
      });
      return this.toDto(updated, sender, count);
    });
  }

  private async cancel(sender: Sender, newsletterId: string): Promise<NewsletterDto> {
    return this.db.transaction(async () => {
      const row = await this.lockScoped(sender, newsletterId);
      if (row.status === 'CANCELLED') return this.toDto(row, sender);
      if (row.status === 'SENT') throw Errors.conflict('INVALID_STATE', 'This newsletter was already sent and cannot be cancelled');
      const updated = await this.db.one(
        `UPDATE notification_campaigns SET status = 'CANCELLED', updated_at = now() WHERE id = $1 RETURNING *`,
        [row.id],
      );
      // Stop every unsent delivery; anything already handed to the provider keeps its truthful status.
      const stopped = await this.db.exec(
        `UPDATE notifications SET status = 'SUPPRESSED', last_error_code = 'CAMPAIGN_CANCELLED', next_attempt_at = NULL, updated_at = now()
          WHERE campaign_id = $1 AND status = 'QUEUED'`,
        [row.id],
      );
      await this.audit.record({
        action: 'newsletter.cancelled',
        resourceType: 'notification_campaign',
        resourceId: row.id,
        businessId: row.business_id,
        regionId: row.region_id,
        detail: { previousStatus: row.status, stoppedDeliveries: stopped.rowCount },
      });
      return this.toDto(updated, sender);
    });
  }

  private async list(sender: Sender, page: PageInput): Promise<{ items: NewsletterDto[]; nextCursor: string | null }> {
    const cursor = parseTimeCursor(page.cursor);
    const col = senderColumn(sender);
    const rows = await this.db.query(
      `SELECT c.*, ${CURSOR_AT('c.created_at')} AS cursor_at FROM notification_campaigns c
        WHERE c.${col} = $1 AND ($2::timestamptz IS NULL OR (c.created_at, c.id) < ($2::timestamptz, $3::uuid))
        ORDER BY c.created_at DESC, c.id DESC LIMIT $4`,
      [senderId(sender), cursor?.at ?? null, cursor?.id ?? null, page.limit + 1],
    );
    const items = rows.slice(0, page.limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > page.limit && last ? encodeCursor({ k: last.cursor_at, id: last.id }) : null;
    const dtos: NewsletterDto[] = [];
    for (const r of items) dtos.push(await this.toDto(r, sender));
    return { items: dtos, nextCursor };
  }

  /** Scoped fetch: the campaign must belong to this sender (never fetched globally, then checked). */
  private async lockScoped(sender: Sender, newsletterId: string): Promise<Row> {
    const col = senderColumn(sender);
    const row = await this.db.maybeOne(`SELECT * FROM notification_campaigns WHERE id = $1 AND ${col} = $2 FOR UPDATE`, [
      newsletterId,
      senderId(sender),
    ]);
    if (!row) throw Errors.notFound('Newsletter not found');
    return row;
  }

  /**
   * Before materialization the count is the live eligible audience; afterwards it is the number of recipients
   * still targeted (queued, delivered or failed) — suppressed/withdrawn recipients are not counted.
   */
  private async toDto(r: Row, sender: Sender, knownCount?: number): Promise<NewsletterDto> {
    const unsent = r.status === 'DRAFT' || r.status === 'SCHEDULED';
    // B11: per-recipient delivery outcomes (aggregate counts only); none exist before materialization.
    const outcomes = unsent
      ? null
      : await this.db.one<{ queued: number; sent: number; failed: number; suppressed: number }>(
          `SELECT count(*) FILTER (WHERE status = 'QUEUED')::int AS queued, count(*) FILTER (WHERE status = 'SENT')::int AS sent,
                  count(*) FILTER (WHERE status = 'FAILED')::int AS failed, count(*) FILTER (WHERE status = 'SUPPRESSED')::int AS suppressed
             FROM notifications WHERE campaign_id = $1`,
          [r.id],
        );
    let count = knownCount;
    if (count === undefined) {
      count = outcomes ? outcomes.queued + outcomes.sent + outcomes.failed : await this.eligibleCount(sender, r.channel, r.audience_rules.audience);
    }
    const cap = (n: number) => Math.min(n, 1_000_000);
    const dto: NewsletterDto = {
      id: r.id,
      channel: r.channel,
      subject: r.subject,
      body: String(r.content?.body ?? ''),
      audience: r.audience_rules.audience,
      status: r.status,
      eligibleRecipientCount: cap(count),
    };
    if (outcomes) dto.delivery = { sent: cap(outcomes.sent), failed: cap(outcomes.failed), suppressed: cap(outcomes.suppressed) };
    if (r.send_at) dto.sendAt = new Date(r.send_at).toISOString();
    return dto;
  }
}
