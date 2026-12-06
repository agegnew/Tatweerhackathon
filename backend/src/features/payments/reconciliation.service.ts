import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { OutboxService } from '../../core/messaging/outbox.service';
import { Actor } from '../../core/security/actor';
import { AccessService, isUuid } from '../memberships/access.service';
import { cursorAtSql, pageOf, readCursor } from '../memberships/keyset';
import { ReconciliationCaseDto, toReconciliationCaseDto } from './payment.types';

/**
 * Reconciliation kinds (06-AIRPAY §8): every captured-but-unapplied or ambiguous payment becomes a recoverable case,
 * never a silent failure.
 */
export type ReconciliationKind =
  | 'LATE_PAYMENT' // provider captured after the checkout expired/was cancelled
  | 'DUPLICATE_CAPTURE' // a second attempt captured for an already paid checkout
  | 'CONTRADICTORY_PROVIDER_EVENTS' // success reported after an authoritative failure
  | 'STOCK_RELEASED' // captured, but the stock reservation was no longer held
  | 'AMOUNT_MISMATCH' // amount/currency/destination differ from the attempt
  | 'PAYMENT_PENDING_TIMEOUT'; // provider outcome still unknown past the bounded hold

/**
 * Payment exception cases (BE-013). Owns `reconciliation_cases`. Cases are unique per (attempt, kind) so repeated
 * webhooks, timeouts and rechecks never duplicate them; each new case publishes `payment.reconciliation_required`
 * once. Resolution never edits historical amounts and never forces PAID: money captured for an unapplied attempt is
 * returned through the refund workflow (BE-020, `refundUnappliedCapture`).
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  /** Opens (or finds) the case for an attempt and kind inside the caller's transaction. */
  async openCase(input: { checkoutId: string; attemptId: string | null; kind: ReconciliationKind; evidence: Record<string, unknown> }): Promise<{ id: string; created: boolean }> {
    if (!this.db.inTransaction()) throw new Error('openCase must run inside a transaction');
    const inserted = await this.db.maybeOne<{ id: string }>(
      `INSERT INTO reconciliation_cases(checkout_id, payment_attempt_id, kind, evidence)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (payment_attempt_id, kind) WHERE payment_attempt_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [input.checkoutId, input.attemptId, input.kind, JSON.stringify(input.evidence)],
    );
    if (!inserted) {
      const existing = await this.db.one<{ id: string }>(`SELECT id FROM reconciliation_cases WHERE payment_attempt_id = $1 AND kind = $2`, [
        input.attemptId,
        input.kind,
      ]);
      return { id: existing.id, created: false };
    }
    const c = await this.db.one(`SELECT business_id, region_id FROM checkouts WHERE id = $1`, [input.checkoutId]);
    await this.outbox.publish({
      type: 'payment.reconciliation_required',
      aggregateType: 'payment_attempt',
      aggregateId: input.attemptId ?? input.checkoutId,
      payload: { paymentAttemptId: input.attemptId, checkoutId: input.checkoutId, reason: input.kind },
    });
    await this.audit.record({
      action: 'payment.reconciliation_opened',
      resourceType: 'reconciliation_case',
      resourceId: inserted.id,
      businessId: c.business_id,
      regionId: c.region_id,
      detail: { kind: input.kind, checkoutId: input.checkoutId, paymentAttemptId: input.attemptId },
    });
    return { id: inserted.id, created: true };
  }

  async hasOpenCase(attemptId: string): Promise<boolean> {
    const r = await this.db.maybeOne(`SELECT 1 FROM reconciliation_cases WHERE payment_attempt_id = $1 AND status <> 'RESOLVED' LIMIT 1`, [attemptId]);
    return !!r;
  }

  /** listReconciliation (region.payments.support): cases of checkouts in the region, newest first. */
  async list(actor: Actor, regionId: string, page: { cursor?: string; limit: number }) {
    await this.access.requireRegion(actor, regionId, 'region.payments.support');
    const c = readCursor(page.cursor);
    const rows = await this.db.query<Row & { id: string; cursor_at: string }>(
      `SELECT rc.*, ${cursorAtSql('rc.created_at')} AS cursor_at
         FROM reconciliation_cases rc JOIN checkouts ch ON ch.id = rc.checkout_id
        WHERE ch.region_id = $1 AND ($2::timestamptz IS NULL OR (rc.created_at, rc.id) < ($2::timestamptz, $3::uuid))
        ORDER BY rc.created_at DESC, rc.id DESC LIMIT $4`,
      [regionId, c?.at ?? null, c?.id ?? null, page.limit + 1],
    );
    const p = pageOf(rows, page.limit);
    return { items: p.rows.map(toReconciliationCaseDto), nextCursor: p.nextCursor };
  }

  /** Case of the region (404 otherwise), optionally locked. */
  async caseInRegion(regionId: string, caseId: string, lock = false): Promise<Row> {
    if (!isUuid(caseId)) throw Errors.notFound('Reconciliation case not found');
    const r = await this.db.maybeOne(
      `SELECT rc.* FROM reconciliation_cases rc JOIN checkouts ch ON ch.id = rc.checkout_id
        WHERE rc.id = $1 AND ch.region_id = $2 ${lock ? 'FOR UPDATE OF rc' : ''}`,
      [caseId, regionId],
    );
    if (!r) throw Errors.notFound('Reconciliation case not found');
    return r;
  }

  async setStatus(caseId: string, status: 'OPEN' | 'INVESTIGATING' | 'RESOLVED', resolution: string | null, evidence: Record<string, unknown> = {}): Promise<Row> {
    return this.db.one(
      `UPDATE reconciliation_cases SET status = $2, resolution = COALESCE($3, resolution), evidence = evidence || $4::jsonb,
              resolved_at = CASE WHEN $2 = 'RESOLVED' THEN COALESCE(resolved_at, now()) ELSE NULL END, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [caseId, status, resolution, JSON.stringify(evidence)],
    );
  }

  toDto(r: Row): ReconciliationCaseDto {
    return toReconciliationCaseDto(r);
  }
}
