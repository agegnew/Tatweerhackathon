import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../../../core/audit/audit.service';
import { AppConfig } from '../../../core/config/app-config';
import { Db, Row } from '../../../core/database/db';
import { Errors } from '../../../core/http/errors';
import { JobRegistry } from '../../../core/jobs/job-registry';
import { OutboxService } from '../../../core/messaging/outbox.service';
import { PersonalDataRegistry, prefixCounts, PrivacyCounts, RetentionPolicy } from '../../../core/privacy/personal-data.registry';
import { CryptoService } from '../../../core/security/crypto.service';
import { RateLimiter } from '../../../core/security/rate-limiter.service';

export const PRIVACY_REQUESTS_JOB = 'privacy.process-requests';
export const RETENTION_SWEEP_JOB = 'privacy.retention-sweep';

export type PrivacyKind = 'EXPORT' | 'DELETE';
export type PrivacyStatus = 'REQUESTED' | 'VERIFYING' | 'PROCESSING' | 'COMPLETED' | 'REJECTED';

export interface PrivacyRequestDto {
  id: string;
  kind: PrivacyKind;
  status: PrivacyStatus;
  createdAt: string;
  completedAt?: string;
  /** EXPORT only: the document can be downloaded until this instant. */
  exportAvailableUntil?: string;
  /** EXPORT only: the document existed and has been destroyed (TTL passed). */
  exportExpired?: boolean;
}

const OPEN: PrivacyStatus[] = ['REQUESTED', 'VERIFYING', 'PROCESSING'];
const MAX_ATTEMPTS = 5;
const BATCH = 20;
export const EXPORT_FORMAT = 'liwa.personal-data-export';

/**
 * BE-036 data-subject requests (POST /me/privacy-requests) and retention.
 *
 * EXPORT: queued, then built by the job from every registered contributor (own data only), encrypted at rest and
 * downloadable by the same recently-authenticated user until PRIVACY_EXPORT_TTL_HOURS, then destroyed.
 *
 * DELETE is staged. Stage 1 (the request transaction): blockers are checked (open orders, payment in flight,
 * business ownership), the account becomes DELETION_PENDING, every session is revoked and contributors stop
 * marketing/processing (consents withdrawn, suppressions, follows removed). Stage 2 (the job, after
 * PRIVACY_DELETION_GRACE_HOURS): contributors delete or anonymize what they own; transaction records that the
 * retention policy keeps (orders, payments, refunds, stamps, audit) stay, linked to an anonymized account with no
 * identifiers. Nothing here asserts a legal retention period: D-011 is OPEN-LIVE.
 */
@Injectable()
export class PrivacyRequestsService implements OnModuleInit {
  private readonly logger = new Logger('Privacy');

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly registry: PersonalDataRegistry,
    private readonly jobs: JobRegistry,
    private readonly limiter: RateLimiter,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: PRIVACY_REQUESTS_JOB, intervalMs: 60_000, run: async () => void (await this.processDue()) });
    this.jobs.register({ name: RETENTION_SWEEP_JOB, intervalMs: 60 * 60_000, run: async () => void (await this.sweep()) });
  }

  get retentionPolicy(): RetentionPolicy {
    const e = this.config.env;
    return { otpDays: e.RETENTION_OTP_DAYS, idempotencyDays: e.RETENTION_IDEMPOTENCY_DAYS, deliveryContactDays: e.RETENTION_DELIVERY_CONTACT_DAYS };
  }

  // ------------------------------------------------------------------------------------------------ requests

  /**
   * Accepts a request for the authenticated (recently verified) user. Runs inside the idempotency transaction.
   * An open request of the same kind is returned instead of creating a second one.
   */
  async request(userId: string, kind: PrivacyKind): Promise<{ id: string; created: boolean }> {
    return this.db.transaction(async () => {
      const user = await this.db.maybeOne(`SELECT id, status FROM users WHERE id = $1 FOR UPDATE`, [userId]);
      if (!user || user.status !== 'ACTIVE') throw Errors.forbidden('This account cannot make privacy requests', 'ACCOUNT_UNAVAILABLE');

      const open = await this.db.maybeOne(`SELECT id FROM privacy_requests WHERE user_id = $1 AND kind = $2 AND status = ANY($3)`, [
        userId,
        kind,
        OPEN,
      ]);
      if (open) return { id: open.id as string, created: false };

      if (kind === 'EXPORT') this.limiter.consume('privacy-export', userId, 3, 86_400);
      if (kind === 'DELETE') {
        const blockers = await this.blockers(userId);
        if (blockers.length) {
          throw Errors.unprocessable(
            'DELETION_BLOCKED',
            'The account has open obligations; finish or cancel them before deleting the account',
            blockers.map((code) => ({ code })),
          );
        }
      }

      const graceHours = kind === 'DELETE' ? this.config.env.PRIVACY_DELETION_GRACE_HOURS : 0;
      const row = await this.db.one<{ id: string }>(
        `INSERT INTO privacy_requests(user_id, kind, status, due_at) VALUES ($1,$2,'REQUESTED', now() + make_interval(hours => $3))
         RETURNING id`,
        [userId, kind, graceHours],
      );

      const restricted: PrivacyCounts = {};
      if (kind === 'DELETE') {
        await this.db.exec(`UPDATE users SET status = 'DELETION_PENDING', updated_at = now() WHERE id = $1`, [userId]);
        for (const c of this.registry.all()) if (c.restrict) prefixCounts(c.name, await c.restrict(userId), restricted);
        await this.db.exec(`UPDATE privacy_requests SET outcome = jsonb_build_object('restricted', $2::jsonb) WHERE id = $1`, [
          row.id,
          JSON.stringify(restricted),
        ]);
      }
      await this.audit.record({
        action: kind === 'DELETE' ? 'privacy.deletion.requested' : 'privacy.export.requested',
        resourceType: 'privacy_request',
        resourceId: row.id,
        actorUserId: userId,
        detail: kind === 'DELETE' ? { graceHours, restricted } : {},
      });
      return { id: row.id, created: true };
    });
  }

  async blockers(userId: string): Promise<string[]> {
    const codes = new Set<string>();
    for (const c of this.registry.all()) if (c.deletionBlockers) for (const code of await c.deletionBlockers(userId)) codes.add(code);
    return [...codes].sort();
  }

  async list(userId: string): Promise<PrivacyRequestDto[]> {
    const rows = await this.db.query(`SELECT ${DTO_COLUMNS} FROM privacy_requests WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20`, [
      userId,
    ]);
    return rows.map(toDto);
  }

  async get(userId: string, requestId: string): Promise<PrivacyRequestDto> {
    const row = await this.db.maybeOne(`SELECT ${DTO_COLUMNS} FROM privacy_requests WHERE id = $1 AND user_id = $2`, [requestId, userId]);
    if (!row) throw Errors.notFound('Privacy request not found');
    return toDto(row);
  }

  /** The decrypted export document for its own (recently authenticated) requester; every download is audited. */
  async downloadExport(userId: string, requestId: string): Promise<Record<string, unknown>> {
    const row = await this.db.maybeOne(
      `SELECT id, kind, status, export_encrypted, export_expires_at, export_purged_at FROM privacy_requests WHERE id = $1 AND user_id = $2`,
      [requestId, userId],
    );
    if (!row || row.kind !== 'EXPORT') throw Errors.notFound('Privacy request not found');
    if (row.status !== 'COMPLETED') throw Errors.conflict('EXPORT_NOT_READY', 'The export is still being prepared');
    if (!row.export_encrypted || new Date(row.export_expires_at).getTime() <= Date.now()) {
      throw Errors.gone('EXPORT_EXPIRED', 'This export has expired; request a new one');
    }
    await this.audit.record({ action: 'privacy.export.downloaded', resourceType: 'privacy_request', resourceId: row.id, actorUserId: userId });
    return JSON.parse(this.crypto.decrypt(row.export_encrypted)) as Record<string, unknown>;
  }

  // ------------------------------------------------------------------------------------------------ job

  /** Processes due requests, each in its own transaction. Returns the number completed. */
  async processDue(limit = BATCH): Promise<number> {
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM privacy_requests WHERE status IN ('REQUESTED','PROCESSING') AND due_at <= now() AND attempt_count < $1
        ORDER BY due_at, id LIMIT $2`,
      [MAX_ATTEMPTS, limit],
    );
    let done = 0;
    for (const { id } of due) {
      try {
        if (await this.processOne(id)) done += 1;
      } catch (err) {
        const code = err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : 'PROCESSING_FAILED';
        await this.db.exec(
          `UPDATE privacy_requests SET status = 'PROCESSING', attempt_count = attempt_count + 1, last_error_code = $2,
                  due_at = now() + make_interval(mins => power(2, LEAST(attempt_count, 6))::int), updated_at = now()
            WHERE id = $1 AND status IN ('REQUESTED','PROCESSING')`,
          [id, code.slice(0, 100)],
        );
        // The message may name a table or constraint, never personal data (no values are interpolated into errors here).
        this.logger.error(`privacy request ${id} failed (${code})`);
      }
    }
    return done;
  }

  private async processOne(id: string): Promise<boolean> {
    return this.db.transaction(
      async () => {
        const req = await this.db.maybeOne(
          `SELECT * FROM privacy_requests WHERE id = $1 AND status IN ('REQUESTED','PROCESSING') AND due_at <= now() FOR UPDATE SKIP LOCKED`,
          [id],
        );
        if (!req) return false;
        return req.kind === 'EXPORT' ? this.completeExport(req) : this.completeDeletion(req);
      },
      { requiresNew: true },
    );
  }

  private async completeExport(req: Row): Promise<boolean> {
    const user = await this.db.maybeOne(`SELECT status FROM users WHERE id = $1`, [req.user_id]);
    if (!user || user.status !== 'ACTIVE') {
      // A deletion overtook the export: never assemble a document for an account being erased.
      await this.finish(req.id, 'REJECTED', { reason: 'ACCOUNT_NOT_ACTIVE' }, 'Account deletion in progress');
      return true;
    }
    const document = await this.buildExport(req.user_id, req.id);
    const ttl = this.config.env.PRIVACY_EXPORT_TTL_HOURS;
    const sections = Object.keys(document.data as object).length;
    await this.db.exec(
      `UPDATE privacy_requests SET status = 'COMPLETED', completed_at = now(), export_encrypted = $2,
              export_expires_at = now() + make_interval(hours => $3), outcome = $4, last_error_code = NULL, updated_at = now()
        WHERE id = $1`,
      [req.id, this.crypto.encrypt(JSON.stringify(document)), ttl, JSON.stringify({ sections })],
    );
    await this.audit.record({
      action: 'privacy.export.completed',
      resourceType: 'privacy_request',
      resourceId: req.id,
      actorUserId: null,
      detail: { sections, ttlHours: ttl },
    });
    await this.outbox.publish({
      type: 'privacy.export.ready',
      aggregateType: 'privacy_request',
      aggregateId: req.id,
      payload: { privacyRequestId: req.id, userId: req.user_id },
    });
    return true;
  }

  async buildExport(userId: string, requestId: string): Promise<Record<string, unknown>> {
    const data: Record<string, unknown> = {};
    for (const c of this.registry.all()) {
      if (!c.export) continue;
      const section = await c.export(userId);
      if (section !== undefined) data[c.name] = section;
    }
    return {
      format: EXPORT_FORMAT,
      formatVersion: 1,
      requestId,
      generatedAt: new Date().toISOString(),
      environment: this.config.env.APP_ENV,
      notice:
        'Personal data held by Liwa about this account. Other people’s data and internal security values (hashes, tokens, codes) are excluded.',
      data,
    };
  }

  private async completeDeletion(req: Row): Promise<boolean> {
    const blockers = await this.blockers(req.user_id);
    if (blockers.length) {
      // Something opened during the grace period (for example a merchant refund in flight): wait, never drop a duty.
      await this.db.exec(
        `UPDATE privacy_requests SET status = 'PROCESSING', last_error_code = $2, due_at = now() + interval '1 hour', updated_at = now()
          WHERE id = $1`,
        [req.id, `BLOCKED:${blockers.join(',')}`.slice(0, 100)],
      );
      return false;
    }
    const erased: PrivacyCounts = {};
    for (const c of this.registry.all()) if (c.erase) prefixCounts(c.name, await c.erase(req.user_id), erased);
    // Exports of an erased account are destroyed with it.
    const exports = await this.db.exec(
      `UPDATE privacy_requests SET export_encrypted = NULL, export_purged_at = now(), updated_at = now()
        WHERE user_id = $1 AND kind = 'EXPORT' AND export_encrypted IS NOT NULL`,
      [req.user_id],
    );
    if (exports.rowCount) erased['privacy.exportsDestroyed'] = exports.rowCount;
    await this.db.exec(`UPDATE users SET status = 'ANONYMIZED', updated_at = now() WHERE id = $1`, [req.user_id]);
    const outcome = { ...(req.outcome ?? {}), erased };
    await this.finish(req.id, 'COMPLETED', outcome);
    await this.audit.record({
      action: 'privacy.deletion.completed',
      resourceType: 'user',
      resourceId: req.user_id,
      actorUserId: null,
      detail: { privacyRequestId: req.id, erased },
    });
    this.logger.log(`privacy deletion ${req.id} completed`);
    return true;
  }

  private async finish(id: string, status: 'COMPLETED' | 'REJECTED', outcome: Record<string, unknown>, reason?: string): Promise<void> {
    await this.db.exec(
      `UPDATE privacy_requests SET status = $2, completed_at = now(), outcome = $3, reason = $4, last_error_code = NULL, updated_at = now()
        WHERE id = $1`,
      [id, status, JSON.stringify(outcome), reason ?? null],
    );
  }

  // ------------------------------------------------------------------------------------------------ retention

  /** Runs every contributor's sweep plus destruction of expired exports. Returns PII-free counters. */
  async sweep(): Promise<PrivacyCounts> {
    const counts: PrivacyCounts = {};
    const purged = await this.db.exec(
      `UPDATE privacy_requests SET export_encrypted = NULL, export_purged_at = now(), updated_at = now()
        WHERE export_encrypted IS NOT NULL AND export_expires_at <= now()`,
    );
    if (purged.rowCount) counts['privacy.exportsExpired'] = purged.rowCount;
    const idem = await this.db.exec(
      `DELETE FROM idempotency_records WHERE id IN (
         SELECT id FROM idempotency_records WHERE status <> 'PROCESSING' AND expires_at < now() - make_interval(days => $1) LIMIT 10000)`,
      [this.config.env.RETENTION_IDEMPOTENCY_DAYS],
    );
    if (idem.rowCount) counts['core.idempotencyRecords'] = idem.rowCount;
    const policy = this.retentionPolicy;
    for (const c of this.registry.all()) {
      if (!c.sweep) continue;
      await this.db.transaction(async () => prefixCounts(c.name, await c.sweep!(policy), counts), { requiresNew: true });
    }
    if (Object.keys(counts).length) {
      await this.db.transaction(
        () =>
          this.audit.record({
            action: 'retention.sweep',
            resourceType: 'retention',
            actorUserId: null,
            // Key names avoid the audit redactor's secret patterns (e.g. "otp") so the counters stay readable.
            detail: {
              counts,
              policy: { verificationChallengeDays: policy.otpDays, idempotencyDays: policy.idempotencyDays, deliveryContactDays: policy.deliveryContactDays },
            },
          }),
        { requiresNew: true },
      );
    }
    return counts;
  }
}

const DTO_COLUMNS = `id, kind, status, created_at, completed_at, export_expires_at, (export_encrypted IS NOT NULL) AS has_export`;

function toDto(r: Row): PrivacyRequestDto {
  const dto: PrivacyRequestDto = {
    id: r.id,
    kind: r.kind,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
  };
  if (r.completed_at) dto.completedAt = new Date(r.completed_at).toISOString();
  if (r.kind === 'EXPORT' && r.status === 'COMPLETED') {
    const live = r.has_export && r.export_expires_at && new Date(r.export_expires_at).getTime() > Date.now();
    if (live) dto.exportAvailableUntil = new Date(r.export_expires_at).toISOString();
    else dto.exportExpired = true;
  }
  return dto;
}
