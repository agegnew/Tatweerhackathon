import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor, requireUserId } from '../../core/security/actor';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import { AccessService } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { ContentResolver, ContentSnapshot, ReportableType } from './content-resolver';

export type ModerationAction = 'HIDE' | 'RESTORE' | 'DISMISS';
export type ReportStatus = 'OPEN' | 'REVIEWED' | 'ACTIONED' | 'DISMISSED' | 'APPEALED';

export interface ModerationReportDto {
  id: string;
  resourceType: ReportableType;
  resourceId: string;
  reason: string;
  status: ReportStatus;
  decision?: string;
  createdAt: string;
  contentSnapshot: ContentSnapshot;
}

/** Payload of `moderation.decided` (schemaVersion 1) for the features that own the content. */
export interface ModerationDecidedPayload {
  reportId: string;
  resourceType: ReportableType;
  resourceId: string;
  decision: ModerationAction;
  regionId: string;
}

/**
 * Decision state machine. `hidden` means the latest decision on this report is HIDE (content currently
 * hidden because of it). RESTORE only undoes a HIDE; DISMISS never applies to hidden content (restore it
 * instead); appeals reopen a decided report for another, independent decision.
 */
export function nextReportStatus(status: ReportStatus, hidden: boolean, action: ModerationAction): ReportStatus | null {
  switch (action) {
    case 'HIDE':
      return !hidden && ['OPEN', 'APPEALED', 'DISMISSED', 'REVIEWED'].includes(status) ? 'ACTIONED' : null;
    case 'RESTORE':
      return hidden && ['ACTIONED', 'APPEALED'].includes(status) ? 'REVIEWED' : null;
    case 'DISMISS':
      return !hidden && ['OPEN', 'APPEALED'].includes(status) ? 'DISMISSED' : null;
  }
}

function toReportDto(r: Row): ModerationReportDto {
  const dto: ModerationReportDto = {
    id: r.id,
    resourceType: r.resource_type,
    resourceId: r.resource_id,
    reason: r.reason,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    contentSnapshot: (r.content_snapshot ?? {}) as ContentSnapshot,
  };
  if (r.decision) dto.decision = `${r.decision}: ${r.decision_reason ?? ''}`.slice(0, 2000);
  return dto;
}

/**
 * Content reports, regional moderation queue and reasoned decisions (BE-035, BR-041, 14-SECURITY §7).
 * Reports never hide anything by themselves — in particular a business owner reporting a negative review
 * only queues it for independent policy review (BR-031: owners cannot delete negative reviews).
 * Decisions require the region permission, a policy reason and an unaffiliated moderator; each one is
 * appended to moderation_decisions, audited and published as `moderation.decided` so the owning feature
 * applies the visibility change. Appeals reopen a decided report while keeping the full history.
 */
@Injectable()
export class ModerationService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly resolver: ContentResolver,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly limiter: RateLimiter,
  ) {}

  async report(actor: Actor, input: { resourceType: ReportableType; resourceId: string; reason: string }) {
    const userId = requireUserId(actor);
    this.limiter.consume('content-report', userId, 30, 3600);
    const content = await this.resolver.resolve(input.resourceType, input.resourceId);
    if (!content) throw Errors.notFound('Content not found');
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne<{ id: string }>(
        `INSERT INTO moderation_reports(reported_by, region_id, resource_type, resource_id, reason, status, business_id, author_user_id, content_snapshot)
         VALUES ($1,$2,$3,$4,$5,'OPEN',$6,$7,$8)
         ON CONFLICT (reported_by, resource_type, resource_id) WHERE status = 'OPEN' DO NOTHING RETURNING id`,
        [userId, content.regionId, input.resourceType, input.resourceId, input.reason, content.businessId, content.authorUserId, JSON.stringify(content.snapshot)],
      );
      if (row) return { accepted: true as const, reference: row.id };
      // Same reporter, same content, still open: acknowledge with the existing report.
      const existing = await this.db.one<{ id: string }>(
        `SELECT id FROM moderation_reports WHERE reported_by = $1 AND resource_type = $2 AND resource_id = $3 AND status = 'OPEN'`,
        [userId, input.resourceType, input.resourceId],
      );
      return { accepted: true as const, reference: existing.id };
    });
  }

  async queue(actor: Actor, regionId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireRegion(actor, regionId, 'region.content.moderate');
    const after = readCursor(page.cursor);
    const rows = await this.db.query(
      `SELECT r.*, ${cursorAtSql('r.created_at')} AS cursor_at FROM moderation_reports r
        WHERE r.region_id = $1 AND r.status IN ('OPEN','APPEALED')
          AND ($2::timestamptz IS NULL OR (r.created_at, r.id) > ($2::timestamptz, $3::uuid))
        ORDER BY r.created_at, r.id LIMIT $4`,
      [regionId, after?.at ?? null, after?.id ?? null, page.limit + 1],
    );
    const { rows: items, nextCursor } = pageOf(rows as Array<Row & { id: string; cursor_at: string }>, page.limit);
    return { items: items.map(toReportDto), nextCursor };
  }

  async getCase(actor: Actor, regionId: string, reportId: string): Promise<ModerationReportDto> {
    await this.access.requireRegion(actor, regionId, 'region.content.moderate');
    const row = await this.db.maybeOne(`SELECT * FROM moderation_reports WHERE id = $1 AND region_id = $2`, [reportId, regionId]);
    if (!row) throw Errors.notFound('Report not found');
    return toReportDto(row);
  }

  /** Decision history (oldest first) for a report in the region; also visible in the region audit trail. */
  async history(regionId: string, reportId: string) {
    return this.db.query(
      `SELECT kind, action, reason, actor_user_id, from_status, to_status, created_at FROM moderation_decisions
        WHERE report_id = $1 AND region_id = $2 ORDER BY created_at, id`,
      [reportId, regionId],
    );
  }

  async decide(actor: Actor, regionId: string, reportId: string, input: { action: ModerationAction; reason: string }) {
    return this.db.transaction(async () => {
      const region = await this.access.requireRegion(actor, regionId, 'region.content.moderate');
      const moderator = region.userId;
      const report = await this.db.maybeOne(`SELECT * FROM moderation_reports WHERE id = $1 AND region_id = $2 FOR UPDATE`, [reportId, regionId]);
      if (!report) throw Errors.notFound('Report not found');
      const affiliated = report.business_id && (await this.access.affiliatedBusinessIds(moderator)).includes(report.business_id);
      if (affiliated || report.reported_by === moderator || report.author_user_id === moderator) {
        throw Errors.forbidden('You are a party to this content; another moderator must decide', 'CONFLICT_OF_INTEREST');
      }
      const next = nextReportStatus(report.status, report.decision === 'HIDE', input.action);
      if (!next) {
        throw Errors.conflict('INVALID_STATE_TRANSITION', `Cannot ${input.action} a report that is ${report.status}${report.decision === 'HIDE' ? ' with hidden content' : ''}`);
      }
      const updated = await this.db.one<{ version: number }>(
        `UPDATE moderation_reports SET status = $2, reviewed_by = $3, decision = $4, decision_reason = $5, reviewed_at = now(),
                version = version + 1, updated_at = now()
          WHERE id = $1 RETURNING version`,
        [reportId, next, moderator, input.action, input.reason],
      );
      const decision = await this.db.one<{ id: string }>(
        `INSERT INTO moderation_decisions(report_id, region_id, kind, action, reason, actor_user_id, from_status, to_status)
         VALUES ($1,$2,'DECISION',$3,$4,$5,$6,$7) RETURNING id`,
        [reportId, regionId, input.action, input.reason, moderator, report.status, next],
      );
      await this.audit.record({
        action: 'moderation.decided',
        resourceType: 'moderation_report',
        resourceId: reportId,
        actorUserId: moderator,
        businessId: report.business_id,
        regionId,
        reason: input.reason,
        detail: { action: input.action, resourceType: report.resource_type, resourceId: report.resource_id, fromStatus: report.status, toStatus: next },
      });
      const payload: ModerationDecidedPayload = {
        reportId,
        resourceType: report.resource_type,
        resourceId: report.resource_id,
        decision: input.action,
        regionId,
      };
      await this.outbox.publish({
        type: 'moderation.decided',
        aggregateType: 'moderation_report',
        aggregateId: reportId,
        aggregateVersion: updated.version,
        payload: payload as unknown as Record<string, unknown>,
      });
      return { accepted: true as const, reference: decision.id };
    });
  }

  /**
   * Records an appeal against a decision (BR-041). The affected business's active members or the content
   * author may appeal a HIDE (ACTIONED); the reporter may appeal a dismissal. Non-parties see 404.
   * Exposed for the content-owning features' appeal endpoints (none exists in the v1 contract yet).
   */
  async appeal(appellantUserId: string, reportId: string, reason: string): Promise<{ reportId: string; status: 'APPEALED' }> {
    if (reason.trim().length < 3) throw Errors.validation('An appeal needs a reason', [{ field: 'reason' }]);
    return this.db.transaction(async () => {
      const report = await this.db.maybeOne(`SELECT * FROM moderation_reports WHERE id = $1 FOR UPDATE`, [reportId]);
      if (!report) throw Errors.notFound('Report not found');
      const isMember = report.business_id ? !!(await this.access.loadBusinessAccess(appellantUserId, report.business_id)) : false;
      const affectedParty = isMember || report.author_user_id === appellantUserId;
      const reporter = report.reported_by === appellantUserId;
      if (!affectedParty && !reporter) throw Errors.notFound('Report not found');
      const allowed = (report.status === 'ACTIONED' && affectedParty) || (report.status === 'DISMISSED' && reporter);
      if (!allowed) throw Errors.conflict('INVALID_STATE_TRANSITION', `A report that is ${report.status} cannot be appealed by you`);
      await this.db.exec(`UPDATE moderation_reports SET status = 'APPEALED', version = version + 1, updated_at = now() WHERE id = $1`, [reportId]);
      await this.db.exec(
        `INSERT INTO moderation_decisions(report_id, region_id, kind, action, reason, actor_user_id, from_status, to_status)
         VALUES ($1,$2,'APPEAL',NULL,$3,$4,$5,'APPEALED')`,
        [reportId, report.region_id, reason.trim(), appellantUserId, report.status],
      );
      await this.audit.record({
        action: 'moderation.appealed',
        resourceType: 'moderation_report',
        resourceId: reportId,
        actorUserId: appellantUserId,
        businessId: report.business_id,
        regionId: report.region_id,
        reason: reason.trim(),
        detail: { fromStatus: report.status },
      });
      return { reportId, status: 'APPEALED' as const };
    });
  }
}
