import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import {
  ExternalChannel,
  NotificationProvider,
  OutboundMessage,
  ProviderFeedback,
  ProviderSendError,
} from '../../core/integrations/notifications/notification-provider';
import { JobRegistry } from '../../core/jobs/job-registry';
import { audienceQuery } from './audience';
import { ConsentsService } from './consents.service';
import { Channel, purposeOf, Sender } from './model';

export const CAMPAIGN_JOB = 'notifications.campaigns';
export const DELIVERY_JOB = 'notifications.deliveries';
/** Provider attempts per delivery before it is marked FAILED (bounded retries). */
export const MAX_DELIVERY_ATTEMPTS = 5;
/** In-flight lease: a worker that crashes mid-send is retried after this, with the same delivery identity. */
const SEND_LEASE_SECONDS = 300;
const DELIVERY_BATCH = 100;
const CAMPAIGN_BATCH = 20;

export type DeliveryOutcome = 'SENT' | 'SUPPRESSED' | 'RETRY' | 'FAILED' | 'SKIPPED';

interface Claim {
  id: string;
  attempt: number;
  message: OutboundMessage;
}

function retryDelaySeconds(attempt: number): number {
  return Math.min(3600, 30 * 2 ** Math.max(0, attempt - 1));
}

function senderOf(row: Row): Sender | null {
  if (row.business_id) return { kind: 'BUSINESS', businessId: row.business_id };
  if (row.region_id) return { kind: 'REGION', regionId: row.region_id };
  return null;
}

/**
 * Delivery worker (BE-027). Two periodic jobs (JobRegistry, advisory-locked):
 *  - `notifications.campaigns`: finalize finished newsletters and materialize due SCHEDULED newsletters into
 *    one QUEUED delivery per consented recipient (dedupe key `newsletter:<campaign>:<user>`).
 *  - `notifications.deliveries`: per delivery, re-check CURRENT consent, channel suppression, campaign state
 *    and account status, then hand it to the NotificationProvider OUTSIDE any database transaction. Provider
 *    failures back off and retry up to MAX_DELIVERY_ATTEMPTS with the same delivery identity; a retry only
 *    re-sends the message and never replays a business transaction.
 * IN_APP marketing is "delivered" by becoming visible in the owner's inbox (no provider call).
 */
@Injectable()
export class NotificationDeliveryService implements OnModuleInit {
  private readonly logger = new Logger('NotificationDelivery');

  constructor(
    private readonly db: Db,
    private readonly jobs: JobRegistry,
    private readonly provider: NotificationProvider,
    private readonly consents: ConsentsService,
    private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    this.jobs.register({
      name: CAMPAIGN_JOB,
      intervalMs: 15_000,
      run: async () => {
        await this.processCampaigns();
      },
    });
    this.jobs.register({
      name: DELIVERY_JOB,
      intervalMs: 5_000,
      run: async () => {
        await this.deliverDue();
      },
    });
  }

  /** Finalizes SENDING newsletters with nothing left queued, then materializes due SCHEDULED ones. */
  async processCampaigns(): Promise<{ finalized: number; materialized: number }> {
    const finalized = await this.db.exec(
      `UPDATE notification_campaigns c SET status = 'SENT', updated_at = now()
        WHERE c.status = 'SENDING'
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.campaign_id = c.id AND n.status = 'QUEUED')`,
    );
    let materialized = 0;
    for (let i = 0; i < CAMPAIGN_BATCH; i++) {
      if (!(await this.materializeNext())) break;
      materialized += 1;
    }
    return { finalized: finalized.rowCount, materialized };
  }

  private async materializeNext(): Promise<boolean> {
    return this.db.transaction(async () => {
      const c = await this.db.maybeOne(
        `SELECT c.*, b.name_en AS business_name, r.name_en AS region_name
           FROM notification_campaigns c
           LEFT JOIN businesses b ON b.id = c.business_id
           LEFT JOIN regions r ON r.id = c.region_id
          WHERE c.status = 'SCHEDULED' AND c.send_at <= now()
          ORDER BY c.send_at, c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED`,
      );
      if (!c) return false;
      const sender = senderOf(c)!;
      const senderName: string = (sender.kind === 'BUSINESS' ? c.business_name : c.region_name) ?? 'Liwa';
      const payload = {
        title: `${senderName}: ${c.subject}`.slice(0, 300),
        body: String(c.content?.body ?? '').slice(0, 3000),
        actionPath: sender.kind === 'BUSINESS' ? `/businesses/${sender.businessId}` : '/return',
        sender: { type: sender.kind, id: sender.kind === 'BUSINESS' ? sender.businessId : sender.regionId, name: senderName },
        purpose: purposeOf(sender),
      };
      const q = audienceQuery(sender, c.channel, c.audience_rules.audience, 6);
      await this.db.exec(
        `INSERT INTO notifications(user_id, business_id, region_id, campaign_id, kind, channel, template_key, payload,
                                   deduplication_key, status)
         SELECT a.user_id, $1::uuid, $2::uuid, $3::uuid, 'MARKETING', $4, 'newsletter', $5::jsonb,
                'newsletter:' || $3::text || ':' || a.user_id::text, 'QUEUED'
           FROM (${q.sql}) a
         ON CONFLICT (deduplication_key) DO NOTHING`,
        [c.business_id, c.region_id, c.id, c.channel, JSON.stringify(payload), ...q.params],
      );
      await this.db.exec(`UPDATE notification_campaigns SET status = 'SENDING', updated_at = now() WHERE id = $1`, [c.id]);
      return true;
    });
  }

  /** Attempts every due QUEUED delivery once. Returns the number examined. */
  async deliverDue(limit = DELIVERY_BATCH): Promise<number> {
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM notifications
        WHERE status = 'QUEUED' AND (next_attempt_at IS NULL OR next_attempt_at <= now())
        ORDER BY created_at, id LIMIT $1`,
      [limit],
    );
    for (const { id } of due) {
      try {
        await this.deliverOne(id);
      } catch (err) {
        this.logger.warn(`delivery ${id} errored: ${(err as Error).message}`);
      }
    }
    return due.length;
  }

  async deliverOne(id: string): Promise<DeliveryOutcome> {
    const claim = await this.db.transaction<Claim | DeliveryOutcome>(async () => {
      const n = await this.db.maybeOne(
        `SELECT n.*, u.status AS user_status, c.status AS campaign_status, c.subject AS campaign_subject, c.content AS campaign_content
           FROM notifications n
           JOIN users u ON u.id = n.user_id
           LEFT JOIN notification_campaigns c ON c.id = n.campaign_id
          WHERE n.id = $1 AND n.status = 'QUEUED' AND (n.next_attempt_at IS NULL OR n.next_attempt_at <= now())
          FOR UPDATE OF n SKIP LOCKED`,
        [id],
      );
      if (!n) return 'SKIPPED';

      const blocked = await this.sendTimeBlock(n);
      if (blocked) {
        await this.db.exec(
          `UPDATE notifications SET status = 'SUPPRESSED', last_error_code = $2, next_attempt_at = NULL, updated_at = now() WHERE id = $1`,
          [id, blocked.reason],
        );
        return 'SUPPRESSED';
      }
      if (n.channel === 'IN_APP') {
        await this.db.exec(
          `UPDATE notifications SET status = 'SENT', sent_at = now(), next_attempt_at = NULL, last_error_code = NULL, updated_at = now() WHERE id = $1`,
          [id],
        );
        return 'SENT';
      }
      const destination = await this.destinationFor(n.user_id, n.channel);
      if (!destination) {
        await this.db.exec(
          `UPDATE notifications SET status = 'SUPPRESSED', last_error_code = 'NO_DESTINATION', next_attempt_at = NULL, updated_at = now() WHERE id = $1`,
          [id],
        );
        return 'SUPPRESSED';
      }
      // Claim with a lease, commit, then call the provider without holding a transaction.
      const claimed = await this.db.one<{ attempt_count: number }>(
        `UPDATE notifications SET attempt_count = attempt_count + 1, next_attempt_at = now() + make_interval(secs => $2), updated_at = now()
          WHERE id = $1 RETURNING attempt_count`,
        [id, SEND_LEASE_SECONDS],
      );
      return { id, attempt: claimed.attempt_count, message: this.compose(n, destination) };
    });
    if (typeof claim === 'string') return claim;

    try {
      const result = await this.provider.send(claim.message);
      // Truthful record: it was handed over even if a cancellation/withdrawal raced the in-flight send.
      await this.db.exec(
        `UPDATE notifications SET status = 'SENT', provider_reference = $2, sent_at = now(), next_attempt_at = NULL,
                last_error_code = NULL, updated_at = now()
          WHERE id = $1 AND status IN ('QUEUED','SUPPRESSED')`,
        [claim.id, result.providerReference],
      );
      return 'SENT';
    } catch (err) {
      const retryable = !(err instanceof ProviderSendError) || err.retryable;
      const code = err instanceof ProviderSendError ? err.code : 'PROVIDER_ERROR';
      if (!retryable || claim.attempt >= MAX_DELIVERY_ATTEMPTS) {
        await this.db.exec(
          `UPDATE notifications SET status = 'FAILED', next_attempt_at = NULL, last_error_code = $2, updated_at = now()
            WHERE id = $1 AND status = 'QUEUED'`,
          [claim.id, code],
        );
        this.logger.warn(`delivery ${claim.id} failed permanently after ${claim.attempt} attempt(s): ${code}`);
        return 'FAILED';
      }
      await this.db.exec(
        `UPDATE notifications SET next_attempt_at = now() + make_interval(secs => $2), last_error_code = $3, updated_at = now()
          WHERE id = $1 AND status = 'QUEUED'`,
        [claim.id, retryDelaySeconds(claim.attempt), code],
      );
      return 'RETRY';
    }
  }

  /**
   * Ingests provider bounce/complaint/unsubscribe feedback. BOUNCE/COMPLAINT activate a (user, channel)
   * suppression and stop queued deliveries on that channel; UNSUBSCRIBE withdraws the consent behind that
   * marketing delivery. Unknown references are ignored. Returns the number of feedback items applied.
   */
  async ingestFeedback(rawBody: string, headers: Record<string, string | undefined> = {}): Promise<number> {
    const items = this.provider.parseFeedback(rawBody, headers);
    let applied = 0;
    for (const f of items) if (await this.applyFeedback(f)) applied += 1;
    return applied;
  }

  private async applyFeedback(f: ProviderFeedback): Promise<boolean> {
    const n = await this.db.maybeOne(
      `SELECT id, user_id, kind, channel, business_id, region_id FROM notifications WHERE provider_reference = $1 LIMIT 1`,
      [f.providerReference],
    );
    if (!n) return false;
    if (f.kind === 'UNSUBSCRIBE') {
      const sender = senderOf(n);
      if (n.kind !== 'MARKETING' || !sender) return false;
      await this.consents.withdraw(n.user_id, sender, n.channel, 'PROVIDER_UNSUBSCRIBE');
      return true;
    }
    await this.db.transaction(async () => {
      await this.db.exec(
        `INSERT INTO notification_suppressions(user_id, channel, reason, active) VALUES ($1,$2,$3,true)
         ON CONFLICT (user_id, channel) DO UPDATE SET active = true, reason = EXCLUDED.reason, updated_at = now()`,
        [n.user_id, n.channel, f.kind],
      );
      await this.db.exec(
        `UPDATE notifications SET status = 'SUPPRESSED', last_error_code = 'CHANNEL_SUPPRESSED', next_attempt_at = NULL, updated_at = now()
          WHERE user_id = $1 AND channel = $2 AND status = 'QUEUED'`,
        [n.user_id, n.channel],
      );
    });
    return true;
  }

  /** Per-recipient checks at send time. Returns the suppression reason, or null when dispatch is allowed. */
  private async sendTimeBlock(n: Row): Promise<{ reason: string } | null> {
    if (n.user_status !== 'ACTIVE') return { reason: 'RECIPIENT_INACTIVE' };
    if (n.kind === 'MARKETING') {
      if (n.campaign_id && n.campaign_status !== 'SENDING') return { reason: 'CAMPAIGN_CANCELLED' };
      const sender = senderOf(n);
      if (!sender) return { reason: 'NO_SENDER' };
      const consentId = await this.consents.currentGrant(n.user_id, sender, n.channel);
      if (!consentId) return { reason: 'CONSENT_WITHDRAWN' };
      n.consent_id = consentId;
    }
    if (n.channel !== 'IN_APP') {
      const suppressed = await this.db.maybeOne(
        `SELECT 1 AS x FROM notification_suppressions WHERE user_id = $1 AND channel = $2 AND active`,
        [n.user_id, n.channel],
      );
      if (suppressed) return { reason: 'CHANNEL_SUPPRESSED' };
    }
    return null;
  }

  /** Read-only destination lookup (`user_identities`, owned by users): EMAIL → email, SMS → phone. */
  private async destinationFor(userId: string, channel: Channel): Promise<string | null> {
    const kind = channel === 'EMAIL' ? 'EMAIL' : channel === 'SMS' ? 'PHONE' : null;
    if (!kind) return null; // PUSH endpoints are not registered in this baseline
    const row = await this.db.maybeOne<{ normalized_identifier: string }>(
      `SELECT normalized_identifier FROM user_identities WHERE user_id = $1 AND kind = $2 ORDER BY verified_at DESC LIMIT 1`,
      [userId, kind],
    );
    return row?.normalized_identifier ?? null;
  }

  private compose(n: Row, destination: string): OutboundMessage {
    const payload = (n.payload ?? {}) as { title?: string; body?: string; sender?: OutboundMessage['sender']; purpose?: string };
    if (n.kind !== 'MARKETING') {
      return {
        deliveryId: n.id,
        kind: 'TRANSACTIONAL',
        channel: n.channel as ExternalChannel,
        destination,
        recipientRef: n.user_id,
        sender: { type: 'PLATFORM', id: null, name: 'Liwa' },
        purpose: n.template_key,
        subject: String(payload.title ?? 'Liwa'),
        body: String(payload.body ?? ''),
      };
    }
    const sender = payload.sender ?? { type: 'PLATFORM' as const, id: null, name: 'Liwa' };
    const purpose = payload.purpose ?? (n.business_id ? 'MERCHANT_MARKETING' : 'REGION_MARKETING');
    const unsubscribeUrl = `${this.config.env.PUBLIC_APP_BASE_URL.replace(/\/$/, '')}/unsubscribe/${this.consents.unsubscribeToken(n.consent_id, n.user_id)}`;
    const purposeText = purpose === 'MERCHANT_MARKETING' ? 'news and offers from this merchant' : 'community news for this region';
    const footer =
      `\n\n—\nSent by ${sender.name} because you opted in to ${purposeText} by ${String(n.channel).toLowerCase()}. ` +
      `Order and receipt messages are not affected.\nUnsubscribe: ${unsubscribeUrl}`;
    return {
      deliveryId: n.id,
      kind: 'MARKETING',
      channel: n.channel as ExternalChannel,
      destination,
      recipientRef: n.user_id,
      sender,
      purpose,
      subject: String(n.campaign_subject ?? payload.title ?? ''),
      body: `${String(n.campaign_content?.body ?? payload.body ?? '')}${footer}`,
      unsubscribeUrl,
    };
  }
}
