import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { encodeCursor } from '../../core/http/pagination';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { isUuid } from '../memberships/access.service';
import { CURSOR_AT, PageInput, parseTimeCursor } from './model';
import { TRANSACTIONAL_TEMPLATES } from './templates';

/** OpenAPI #Notification. */
export interface NotificationDto {
  id: string;
  kind: 'TRANSACTIONAL' | 'MARKETING';
  title: string;
  body: string;
  actionPath?: string;
  createdAt: string;
  read: boolean;
}

/**
 * Private in-app inbox (BE-027). Only the owner lists or marks their notices; only delivered (SENT) IN_APP
 * rows are visible — queued, suppressed or failed deliveries and outbound EMAIL/SMS records never appear.
 */
@Injectable()
export class InboxService {
  constructor(private readonly db: Db) {}

  async list(userId: string, page: PageInput): Promise<{ items: NotificationDto[]; nextCursor: string | null }> {
    const cursor = parseTimeCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT n.id, n.kind, n.payload, n.read_at, n.created_at, ${CURSOR_AT('n.created_at')} AS cursor_at
         FROM notifications n
        WHERE n.user_id = $1 AND n.channel = 'IN_APP' AND n.status = 'SENT'
          AND ($2::timestamptz IS NULL OR (n.created_at, n.id) < ($2::timestamptz, $3::uuid))
        ORDER BY n.created_at DESC, n.id DESC LIMIT $4`,
      [userId, cursor?.at ?? null, cursor?.id ?? null, page.limit + 1],
    );
    const items = rows.slice(0, page.limit);
    const last = items[items.length - 1];
    const nextCursor = rows.length > page.limit && last ? encodeCursor({ k: last.cursor_at, id: last.id }) : null;
    return { items: items.map(toNotificationDto), nextCursor };
  }

  /** Marks the caller's own notice read (idempotent). Another user's notice is invisible: 404. */
  async markRead(userId: string, notificationId: string): Promise<NotificationDto> {
    const row = await this.db.maybeOne(
      `UPDATE notifications SET read_at = COALESCE(read_at, now()), updated_at = now()
        WHERE id = $1 AND user_id = $2 AND channel = 'IN_APP' AND status = 'SENT'
        RETURNING id, kind, payload, read_at, created_at`,
      [notificationId, userId],
    );
    if (!row) throw Errors.notFound('Notification not found');
    return toNotificationDto(row);
  }

  /**
   * Outbox consumer effect: one operational in-app notice per (event type, subject, recipient). No marketing
   * consent is required or consulted. A guest purchase (`customerUserId: null`) produces nothing.
   * Returns true when a new notice was created.
   */
  async createTransactional(event: DomainEvent): Promise<boolean> {
    const template = TRANSACTIONAL_TEMPLATES[event.type];
    if (!template) return false;
    const p = (event.payload ?? {}) as Record<string, unknown>;
    const recipient = p.customerUserId ?? p.userId;
    if (!isUuid(recipient)) return false;
    const user = await this.db.maybeOne<{ locale: 'en' | 'ar'; status: string }>(`SELECT locale, status FROM users WHERE id = $1`, [recipient]);
    if (!user || user.status !== 'ACTIVE') return false;

    const refs = await this.db.one(
      `SELECT (SELECT jsonb_build_object('id', id, 'en', name_en, 'ar', name_ar) FROM businesses WHERE id = $1) AS business,
              (SELECT id FROM regions WHERE id = $2) AS region_id`,
      [isUuid(p.businessId) ? p.businessId : null, isUuid(p.regionId) ? p.regionId : null],
    );
    const business = refs.business as { id: string; en: string; ar: string | null } | null;
    const ar = user.locale === 'ar';
    const content = template.render({ payload: p, ar, businessName: business ? (ar && business.ar ? business.ar : business.en) : null });
    const subject = typeof p[template.subjectField] === 'string' ? (p[template.subjectField] as string) : event.aggregateId;

    const inserted = await this.db.query(
      `INSERT INTO notifications(user_id, business_id, region_id, kind, channel, template_key, payload, deduplication_key, status, sent_at)
       VALUES ($1,$2,$3,'TRANSACTIONAL','IN_APP',$4,$5,$6,'SENT', now())
       ON CONFLICT (deduplication_key) DO NOTHING RETURNING id`,
      [
        recipient,
        business?.id ?? null,
        refs.region_id ?? null,
        event.type,
        JSON.stringify(content),
        `tx:${event.type}:${subject}:${recipient}`,
      ],
    );
    return inserted.length > 0;
  }
}

export function toNotificationDto(r: Row): NotificationDto {
  const payload = (r.payload ?? {}) as { title?: unknown; body?: unknown; actionPath?: unknown };
  const dto: NotificationDto = {
    id: r.id,
    kind: r.kind,
    title: String(payload.title ?? '').slice(0, 300),
    body: String(payload.body ?? '').slice(0, 3000),
    createdAt: new Date(r.created_at).toISOString(),
    read: !!r.read_at,
  };
  if (typeof payload.actionPath === 'string' && payload.actionPath) dto.actionPath = payload.actionPath.slice(0, 500);
  return dto;
}
