import { Injectable, OnModuleInit } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { PaymentProvider, ProviderMethod, ProviderPaymentStatus } from '../../core/integrations/payments/payment-provider';
import { JobRegistry } from '../../core/jobs/job-registry';
import { Actor, actorScope } from '../../core/security/actor';
import { checkoutPayeeKey } from '../airpay/checkout.types';
import { CheckoutsService } from '../airpay/checkouts.service';
import { AccessService } from '../memberships/access.service';
import { isManualAttempt } from './payment.types';
import { ProviderCallIdempotency } from './provider-call-idempotency';
import { ReconciliationService } from './reconciliation.service';
import { SaleFinalizationService } from './sale-finalization.service';

export const PENDING_TIMEOUT_JOB = 'payments.pending-timeout';
const OP_RECHECK = 'recheckPayment';

/**
 * Bounded pending payments and operator rechecks (BE-013).
 *
 * Job `payments.pending-timeout`: a checkout PAYMENT_PENDING beyond opened_at + PAYMENT_HOLD_MAX_SECONDS is resolved
 * from authoritative facts only. An unconfirmed manual selection (no money moved) is cancelled and the checkout
 * expires (holds released). A provider attempt is inspected outside any transaction: a definitive result is applied
 * exactly like a webhook; an unknown result opens ONE `PAYMENT_PENDING_TIMEOUT` reconciliation case and keeps the
 * checkout PAYMENT_PENDING with its stock held — money is never declared failed because a timer elapsed.
 *
 * recheckPayment: region payment support asks the provider again; success is applied through the same finalization
 * commit (no manual PAID override), failure resolves the case, anything else leaves it under investigation.
 */
@Injectable()
export class PaymentRecoveryService implements OnModuleInit {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly access: AccessService,
    private readonly provider: PaymentProvider,
    private readonly checkouts: CheckoutsService,
    private readonly finalization: SaleFinalizationService,
    private readonly reconciliation: ReconciliationService,
    private readonly idempotency: ProviderCallIdempotency,
    private readonly audit: AuditService,
    private readonly jobs: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.jobs.register({ name: PENDING_TIMEOUT_JOB, intervalMs: 60_000, run: async () => void (await this.processPendingTimeouts()) });
  }

  async processPendingTimeouts(limit = 50): Promise<number> {
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM checkouts
        WHERE status = 'PAYMENT_PENDING' AND opened_at + make_interval(secs => $1) <= now()
        ORDER BY opened_at LIMIT $2`,
      [this.config.env.PAYMENT_HOLD_MAX_SECONDS, limit],
    );
    let handled = 0;
    for (const { id } of due) {
      const a = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE checkout_id = $1 AND status IN ('CREATED','PENDING')`, [id]);
      if (!a || isManualAttempt(a)) {
        handled += await this.db.transaction(async () => {
          const c = await this.checkouts.lockCheckout(id);
          if (!c || c.status !== 'PAYMENT_PENDING') return 0;
          const active = await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE checkout_id = $1 AND status IN ('CREATED','PENDING') FOR UPDATE`, [id]);
          if (active && !isManualAttempt(active)) return 0; // changed meanwhile; next run inspects it
          if (active) await this.db.exec(`UPDATE payment_attempts SET status = 'CANCELLED', updated_at = now() WHERE id = $1`, [active.id]);
          await this.checkouts.returnToOpen(c); // original hold passed → OPEN → EXPIRED, holds released
          return 1;
        });
        continue;
      }
      const resumed = await this.ensureProviderReference(a);
      const status = await this.inspect(resumed);
      handled += await this.db.transaction(async () => {
        await this.applyProviderStatus(resumed, status, { source: 'pending-timeout' });
        return 1;
      });
    }
    return handled;
  }

  /** recheckPayment (region.payments.support, Idempotency-Key, 202). The provider call runs outside transactions. */
  async recheck(actor: Actor, regionId: string, caseId: string, rawKey: string | undefined, path: string): Promise<{ status: number; body: unknown; replayed: boolean }> {
    const region = await this.access.requireRegion(actor, regionId, 'region.payments.support');
    const scope = actorScope(actor)!;
    const key = this.idempotency.requireKey(rawKey);
    const hash = this.idempotency.requestHash('POST', path, {});
    const phase1 = await this.db.transaction(async () => {
      const replay = await this.idempotency.claim(scope, OP_RECHECK, key, hash);
      if (replay) return { replay };
      return { row: await this.reconciliation.caseInRegion(region.regionId, caseId) };
    });
    if (phase1.replay) return { status: phase1.replay.status, body: phase1.replay.body, replayed: true };
    const kase = phase1.row!;
    try {
      const stored = kase.payment_attempt_id
        ? await this.db.maybeOne(`SELECT * FROM payment_attempts WHERE id = $1`, [kase.payment_attempt_id])
        : null;
      const attempt = stored ? await this.ensureProviderReference(stored) : null;
      const providerAttempt = attempt && !isManualAttempt(attempt) && attempt.provider === this.provider.name && attempt.provider_reference;
      const status = providerAttempt ? await this.inspect(attempt) : null;
      return await this.db.transaction(async () => {
        let updated: Row;
        const current = await this.reconciliation.caseInRegion(region.regionId, caseId);
        if (current.status === 'RESOLVED') {
          updated = current;
        } else if (!attempt || !status) {
          updated = await this.reconciliation.setStatus(caseId, 'INVESTIGATING', 'No provider status is available for this case; investigate with merchant evidence', {
            recheckedAt: new Date().toISOString(),
          });
        } else {
          const resolution = await this.applyProviderStatus(attempt, status, { source: 'recheck', caseId });
          updated = await this.reconciliation.setStatus(caseId, resolution.caseStatus, resolution.note, {
            recheckedAt: new Date().toISOString(),
            providerOutcome: status.outcome,
          });
        }
        await this.audit.record({
          action: 'payment.reconciliation_rechecked',
          resourceType: 'reconciliation_case',
          resourceId: caseId,
          actorUserId: region.userId,
          regionId: region.regionId,
          detail: { providerOutcome: status?.outcome ?? null, status: updated.status },
        });
        const body = { data: this.reconciliation.toDto(updated) };
        await this.idempotency.complete(scope, OP_RECHECK, key, 202, body);
        return { status: 202, body, replayed: false };
      });
    } catch (err) {
      await this.db.transaction(() => this.idempotency.release(scope, OP_RECHECK, key)).catch(() => undefined);
      throw err;
    }
  }

  // ------------------------------------------------------------------------------------------------ internals

  /**
   * An attempt whose provider call failed (outage) is left CREATED without a provider reference; nothing could be
   * inspected or rechecked and the checkout stayed frozen. Resume the same provider call with the attempt's durable
   * idempotency key (outside any transaction) so the provider returns the one payment for that key, then record the
   * reference exactly as the original call would have. If the provider is still unreachable the attempt is unchanged.
   */
  private async ensureProviderReference(a: Row): Promise<Row> {
    if (a.provider_reference || isManualAttempt(a) || a.provider !== this.provider.name || a.status !== 'CREATED') return a;
    const c = await this.db.one(`SELECT business_id, campaign_version_id FROM checkouts WHERE id = $1`, [a.checkout_id]);
    let result;
    try {
      result = await this.provider.createPayment({
        attemptId: a.id,
        idempotencyKey: a.provider_idempotency_key,
        amountMinor: a.amount_minor,
        currency: 'AED',
        method: a.method as ProviderMethod,
        merchantAccount: this.provider.merchantAccountFor(checkoutPayeeKey(c)),
      });
    } catch {
      return a;
    }
    return this.db.transaction(async () => {
      await this.checkouts.lockCheckout(a.checkout_id);
      return this.db.one(
        `UPDATE payment_attempts SET provider_reference = COALESCE(provider_reference, $2),
                status = CASE WHEN status = 'CREATED' THEN 'PENDING' ELSE status END, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [a.id, result.providerReference],
      );
    });
  }

  private async inspect(a: Row): Promise<ProviderPaymentStatus> {
    if (!a.provider_reference || a.provider !== this.provider.name) return { providerReference: a.provider_reference ?? '', outcome: 'PENDING' };
    try {
      return await this.provider.inspectPayment(a.provider_reference);
    } catch {
      return { providerReference: a.provider_reference, outcome: 'PENDING' };
    }
  }

  /**
   * Applies an authoritative provider status to an attempt inside the caller's transaction and describes the
   * resulting case state. Lock order is preserved by the finalization primitives (checkout → attempt).
   */
  private async applyProviderStatus(
    attempt: Row,
    status: ProviderPaymentStatus,
    ctx: { source: 'pending-timeout' | 'recheck'; caseId?: string },
  ): Promise<{ caseStatus: 'INVESTIGATING' | 'RESOLVED'; note: string }> {
    const c = await this.db.one(`SELECT business_id, campaign_version_id FROM checkouts WHERE id = $1`, [attempt.checkout_id]);
    // A success is applied only when the provider reports the exact amount, currency and destination; a status that
    // omits any of them cannot be verified and is treated like a mismatch (investigated, never applied blindly).
    const mismatch =
      status.amountMinor !== attempt.amount_minor ||
      status.currency !== attempt.currency ||
      status.merchantAccount !== this.provider.merchantAccountFor(checkoutPayeeKey(c));
    if (status.outcome === 'SUCCEEDED' && mismatch) {
      await this.reconciliation.openCase({
        checkoutId: attempt.checkout_id,
        attemptId: attempt.id,
        kind: 'AMOUNT_MISMATCH',
        evidence: { source: ctx.source, reportedAmountMinor: status.amountMinor ?? null, expectedAmountMinor: attempt.amount_minor },
      });
      return { caseStatus: 'INVESTIGATING', note: 'Provider reports a capture that does not match the attempt amount/currency/destination' };
    }
    if (status.outcome === 'SUCCEEDED') {
      const r = await this.finalization.applySuccessfulAttempt({
        checkoutId: attempt.checkout_id,
        attemptId: attempt.id,
        provider: { providerReference: status.providerReference },
      });
      if (r.outcome === 'APPLIED' || r.outcome === 'ALREADY_APPLIED') {
        return { caseStatus: 'RESOLVED', note: 'Provider confirmed the capture; the payment is applied to the checkout and the order exists' };
      }
      return {
        caseStatus: 'INVESTIGATING',
        note: 'Provider confirmed a capture the checkout can no longer accept; return it through the refund workflow',
      };
    }
    if (status.outcome === 'FAILED' || status.outcome === 'CANCELLED') {
      const r = await this.finalization.applyFailedAttempt(attempt.checkout_id, attempt.id, status.outcome);
      const current = await this.db.one(`SELECT status, applied_to_checkout FROM payment_attempts WHERE id = $1`, [attempt.id]);
      if (r.changed || current.status === 'FAILED' || current.status === 'CANCELLED') {
        return { caseStatus: 'RESOLVED', note: `Provider reports ${status.outcome.toLowerCase()}; no money was captured for this attempt` };
      }
      return { caseStatus: 'INVESTIGATING', note: 'Provider reports no capture but the attempt is recorded as captured; investigate' };
    }
    // Still unknown: never declare failure because a timer elapsed.
    if (ctx.source === 'pending-timeout') {
      const checkout = await this.checkouts.lockCheckout(attempt.checkout_id);
      if (checkout?.status === 'PAYMENT_PENDING') {
        await this.reconciliation.openCase({
          checkoutId: attempt.checkout_id,
          attemptId: attempt.id,
          kind: 'PAYMENT_PENDING_TIMEOUT',
          evidence: {
            providerReference: attempt.provider_reference ?? null,
            pendingSince: checkout.opened_at ? new Date(checkout.opened_at).toISOString() : null,
            boundSeconds: this.config.env.PAYMENT_HOLD_MAX_SECONDS,
          },
        });
      }
    }
    return { caseStatus: 'INVESTIGATING', note: 'Provider still reports the payment as pending' };
  }
}
