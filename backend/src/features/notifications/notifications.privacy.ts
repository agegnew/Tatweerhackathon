import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';
import { ConsentsService } from './consents.service';
import { CHANNELS, Channel, Sender } from './model';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/**
 * BE-036 share of communication data. Deletion withdraws every marketing consent with evidence (consent events
 * are retained as proof of what was permitted and when — D-011), suppresses every channel so no future marketing
 * or scheduled newsletter can reach the account, and erases the in-app inbox.
 */
@Injectable()
export class NotificationsPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'communications';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
    private readonly consents: ConsentsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const consents = await this.db.query(
      `SELECT c.id, c.business_id, b.name_en AS business_name, c.region_id, r.name_en AS region_name, c.channel, c.purpose, c.granted,
              c.policy_version, c.source, c.changed_at,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('granted', e.granted, 'policyVersion', e.policy_version, 'source', e.source,
                                                           'at', e.created_at) ORDER BY e.created_at, e.id)
                          FROM consent_events e WHERE e.consent_id = c.id), '[]') AS history
         FROM communication_consents c
         LEFT JOIN businesses b ON b.id = c.business_id
         LEFT JOIN regions r ON r.id = c.region_id
        WHERE c.user_id = $1 ORDER BY c.created_at, c.id`,
      [userId],
    );
    const inbox = await this.db.query(
      `SELECT kind, channel, template_key, payload, status, read_at, created_at FROM notifications
        WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1000`,
      [userId],
    );
    const suppressions = await this.db.query(`SELECT channel, reason, active, created_at FROM notification_suppressions WHERE user_id = $1`, [userId]);
    return {
      consents: consents.map((c) => ({
        sender: c.business_id ? { businessId: c.business_id, name: c.business_name } : { regionId: c.region_id, name: c.region_name },
        channel: c.channel,
        purpose: c.purpose,
        granted: c.granted,
        policyVersion: c.policy_version,
        source: c.source,
        changedAt: iso(c.changed_at),
        history: c.history,
      })),
      notifications: inbox.map((n) => ({
        kind: n.kind,
        channel: n.channel,
        template: n.template_key,
        title: typeof n.payload?.title === 'string' ? n.payload.title : undefined,
        body: typeof n.payload?.body === 'string' ? n.payload.body : undefined,
        status: n.status,
        readAt: iso(n.read_at),
        createdAt: iso(n.created_at),
      })),
      suppressions: suppressions.map((s) => ({ channel: s.channel, reason: s.reason, active: s.active, since: iso(s.created_at) })),
    };
  }

  async restrict(userId: string): Promise<PrivacyCounts> {
    const granted = await this.db.query(
      `SELECT business_id, region_id, channel FROM communication_consents WHERE user_id = $1 AND granted ORDER BY id`,
      [userId],
    );
    let withdrawn = 0;
    for (const g of granted) {
      const sender: Sender = g.business_id ? { kind: 'BUSINESS', businessId: g.business_id } : { kind: 'REGION', regionId: g.region_id };
      if (await this.consents.withdraw(userId, sender, g.channel as Channel, 'ACCOUNT_DELETION')) withdrawn += 1;
    }
    for (const channel of CHANNELS) {
      await this.db.exec(
        `INSERT INTO notification_suppressions(user_id, channel, reason, active) VALUES ($1,$2,'ACCOUNT_DELETION', true)
         ON CONFLICT (user_id, channel) DO UPDATE SET reason = 'ACCOUNT_DELETION', active = true, updated_at = now()`,
        [userId, channel],
      );
    }
    // Anything still queued (marketing or operational) is no longer delivered to an account being deleted.
    const queued = await this.db.exec(
      `UPDATE notifications SET status = 'SUPPRESSED', last_error_code = 'ACCOUNT_DELETION', next_attempt_at = NULL, updated_at = now()
        WHERE user_id = $1 AND status = 'QUEUED'`,
      [userId],
    );
    return { consentsWithdrawn: withdrawn, channelsSuppressed: CHANNELS.length, queuedSuppressed: queued.rowCount };
  }

  async erase(userId: string): Promise<PrivacyCounts> {
    const inbox = await this.db.exec(`DELETE FROM notifications WHERE user_id = $1`, [userId]);
    const { n } = await this.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM communication_consents WHERE user_id = $1`, [userId]);
    return { notificationsDeleted: inbox.rowCount, consentEvidenceRetained: n };
  }
}
