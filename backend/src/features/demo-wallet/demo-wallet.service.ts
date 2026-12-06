import { Injectable } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import { AppConfig } from '../../core/config/app-config';
import { Db, Row } from '../../core/database/db';
import { Errors } from '../../core/http/errors';
import { Actor, requireUserId } from '../../core/security/actor';
import { CryptoService } from '../../core/security/crypto.service';
import { RateLimiter } from '../../core/security/rate-limiter.service';
import {
  DEMO_CREDIT_REASON,
  DEMO_WALLET_HISTORY_LIMIT,
  DEMO_WALLET_MAX_BALANCE_MINOR,
  DEMO_WALLET_PROVIDER,
  DemoWalletDto,
} from './demo-wallet.types';

type AccountKind = 'USER' | 'MERCHANT' | 'DEMO_ISSUER';

export interface WalletPaymentInput {
  payerUserId: string;
  businessId: string;
  paymentAttemptId: string;
  amountMinor: number;
  reason: string;
}

export interface WalletRefundInput {
  refundId: string;
  paymentAttemptId: string;
  amountMinor: number;
  reason: string;
}

/**
 * AirPay demo wallet adapter (BE-033, 06-AIRPAY §9, 11-DATABASE-DESIGN §9). Owns `demo_wallet_accounts` and
 * `demo_wallet_transfers`. Demo units only: no real top-up, withdrawal or person-to-person transfer exists, every
 * account and transfer is `is_simulated`, and payments made with it carry assurance SIMULATED.
 *
 * Availability: only with DEMO_FEATURES_ENABLED and a non-production-like APP_ENV (production configuration already
 * refuses demo features at startup, T-042). Otherwise the wallet routes answer 404 and DEMO_WALLET is not offered.
 *
 * Ledger protocol (the same for every writer): ensure the accounts exist, lock the participating account rows in
 * stable id order (`FOR UPDATE`), sum prior credits/debits under those locks, verify the debited USER/MERCHANT account
 * covers the amount, then insert ONE immutable double-sided transfer row. The DEMO_ISSUER account is the only source
 * of demo credits and is the only account whose balance is negative (it mirrors every credit issued), so the sum of
 * all balances is always zero.
 *
 *  - credits: DEMO_ISSUER → USER, deduplicated by `credit:<user>:<hash(Idempotency-Key)>`, bounded per user;
 *  - payments: USER → MERCHANT, one forward transfer per payment attempt (`wallet_forward_payment_once`);
 *  - refunds: MERCHANT → USER reversal of the forward transfer, one per refund (`refund_id` unique), the sum of
 *    reversals bounded by the original amount (partial refunds allowed).
 */
@Injectable()
export class DemoWalletService {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly limiter: RateLimiter,
  ) {}

  /** True only in local/test/demo environments with demo features on (never in staging or production). */
  get available(): boolean {
    return this.config.demoEnabled && !this.config.isProductionLike;
  }

  /** Attempts paid from the demo wallet (refunds settle them through the wallet ledger, not a provider). */
  isWalletAttempt(attempt: Row): boolean {
    return attempt.provider === DEMO_WALLET_PROVIDER;
  }

  // ============================================================================================ API

  /** getDemoWallet — the caller's own simulated balance and latest transfers (account created on first use). */
  async getWallet(actor: Actor): Promise<DemoWalletDto> {
    this.requireAvailable();
    const userId = requireUserId(actor);
    const account = await this.ensureAccount('USER', userId);
    return this.walletDto(account);
  }

  /**
   * addDemoCredit — runs inside the @Idempotent interceptor transaction. Issues demo units from the DEMO_ISSUER
   * account to the caller's wallet. A replayed intent (same Idempotency-Key, even after the replay record expired)
   * never credits twice. Refused (422 DEMO_CREDIT_LIMIT) when the balance would exceed the per-user ceiling.
   */
  async addCredit(actor: Actor, idempotencyKey: string | undefined, amountMinor: number): Promise<DemoWalletDto> {
    this.requireAvailable();
    const userId = requireUserId(actor);
    this.limiter.consume('demo-wallet-credit', userId, 20, 60);
    const sourceKey = `credit:${userId}:${this.crypto.sha256Hex(idempotencyKey ?? this.crypto.randomToken(16))}`;
    return this.db.transaction(async () => {
      const issuer = await this.ensureAccount('DEMO_ISSUER', null);
      const account = await this.ensureAccount('USER', userId);
      await this.lockAccounts([issuer.id, account.id]);
      const existing = await this.db.maybeOne(`SELECT id FROM demo_wallet_transfers WHERE source_key = $1`, [sourceKey]);
      if (!existing) {
        const balance = await this.balanceOf(account.id);
        if (balance + amountMinor > DEMO_WALLET_MAX_BALANCE_MINOR) {
          throw Errors.unprocessable('DEMO_CREDIT_LIMIT', 'This credit would take the demo wallet above its simulated balance limit', [
            { balanceMinor: balance, maxBalanceMinor: DEMO_WALLET_MAX_BALANCE_MINOR },
          ]);
        }
        const transfer = await this.insertTransfer({
          debitAccountId: issuer.id,
          creditAccountId: account.id,
          amountMinor,
          sourceKey,
          reason: DEMO_CREDIT_REASON,
        });
        await this.audit.record({
          action: 'demo_wallet.credited',
          resourceType: 'demo_wallet_transfer',
          resourceId: transfer.id,
          actorUserId: userId,
          detail: { accountId: account.id, amountMinor, balanceAfterMinor: balance + amountMinor, source: 'DEMO_ISSUER', isSimulated: true },
        });
      }
      return this.walletDto(account);
    });
  }

  // ============================================================================================ ledger commands

  /**
   * Debits the payer's wallet and credits the merchant's wallet for one payment attempt (USER → MERCHANT), inside the
   * caller's payment transaction (lock order: checkout → payment attempt → wallet accounts). Returns the existing
   * forward transfer when the attempt was already paid. 422 INSUFFICIENT_DEMO_BALANCE when the balance does not
   * cover the amount — the caller's transaction rolls back and no attempt is applied.
   */
  async payMerchant(input: WalletPaymentInput): Promise<Row> {
    if (!this.db.inTransaction()) throw new Error('payMerchant must run inside the payment transaction');
    if (!this.available) throw Errors.featureDisabled('The demo wallet');
    const payer = await this.ensureAccount('USER', input.payerUserId);
    const merchant = await this.ensureAccount('MERCHANT', input.businessId);
    await this.lockAccounts([payer.id, merchant.id]);
    const existing = await this.db.maybeOne(
      `SELECT * FROM demo_wallet_transfers WHERE payment_attempt_id = $1 AND reversal_of IS NULL`,
      [input.paymentAttemptId],
    );
    if (existing) return existing;
    const balance = await this.balanceOf(payer.id);
    if (balance < input.amountMinor) {
      throw Errors.unprocessable(
        'INSUFFICIENT_DEMO_BALANCE',
        'Your demo wallet balance does not cover this payment; add demo credit or choose another payment method',
        [{ balanceMinor: balance, requiredMinor: input.amountMinor }],
      );
    }
    return this.insertTransfer({
      debitAccountId: payer.id,
      creditAccountId: merchant.id,
      amountMinor: input.amountMinor,
      paymentAttemptId: input.paymentAttemptId,
      sourceKey: `payment:${input.paymentAttemptId}`,
      reason: input.reason,
    });
  }

  /**
   * Returns refunded demo units to the payer (MERCHANT → USER) as a reversal of the attempt's forward transfer, inside
   * the caller's refund transaction (lock order: order → payment attempt → refund → forward transfer → accounts).
   * Idempotent per refund; the sum of reversals never exceeds the original payment (409 REFUND_LIMIT_EXCEEDED).
   */
  async refundToPayer(input: WalletRefundInput): Promise<Row> {
    if (!this.db.inTransaction()) throw new Error('refundToPayer must run inside the refund transaction');
    const forward = await this.db.maybeOne(
      `SELECT * FROM demo_wallet_transfers WHERE payment_attempt_id = $1 AND reversal_of IS NULL FOR UPDATE`,
      [input.paymentAttemptId],
    );
    if (!forward) throw Errors.conflict('DEMO_WALLET_PAYMENT_MISSING', 'No demo wallet payment is recorded for this payment attempt');
    const done = await this.db.maybeOne(`SELECT * FROM demo_wallet_transfers WHERE refund_id = $1`, [input.refundId]);
    if (done) return done;
    await this.lockAccounts([forward.debit_account_id, forward.credit_account_id]);
    const { reversed } = await this.db.one<{ reversed: number }>(
      `SELECT COALESCE(sum(amount_minor), 0)::bigint AS reversed FROM demo_wallet_transfers WHERE reversal_of = $1`,
      [forward.id],
    );
    if (reversed + input.amountMinor > forward.amount_minor) {
      throw Errors.conflict('REFUND_LIMIT_EXCEEDED', 'The refund exceeds the demo wallet payment less what was already returned', [
        { refundableMinor: Math.max(0, forward.amount_minor - reversed) },
      ]);
    }
    const merchantBalance = await this.balanceOf(forward.credit_account_id);
    if (merchantBalance < input.amountMinor) {
      throw Errors.conflict('INSUFFICIENT_DEMO_BALANCE', 'The merchant demo wallet cannot cover this refund', [
        { balanceMinor: merchantBalance, requiredMinor: input.amountMinor },
      ]);
    }
    return this.insertTransfer({
      debitAccountId: forward.credit_account_id,
      creditAccountId: forward.debit_account_id,
      amountMinor: input.amountMinor,
      paymentAttemptId: input.paymentAttemptId,
      refundId: input.refundId,
      reversalOf: forward.id,
      sourceKey: `refund:${input.refundId}`,
      reason: input.reason,
    });
  }

  // ============================================================================================ internals

  private requireAvailable(): void {
    if (!this.available) throw Errors.notFound();
  }

  /** The account of an owner (created on first use; concurrent creators converge on the unique index). */
  private async ensureAccount(kind: AccountKind, ownerId: string | null): Promise<{ id: string }> {
    const where =
      kind === 'USER' ? `kind = 'USER' AND user_id = $1` : kind === 'MERCHANT' ? `kind = 'MERCHANT' AND business_id = $1` : `kind = 'DEMO_ISSUER'`;
    const params = kind === 'DEMO_ISSUER' ? [] : [ownerId];
    const find = () => this.db.maybeOne<{ id: string }>(`SELECT id FROM demo_wallet_accounts WHERE ${where}`, params);
    const found = await find();
    if (found) return found;
    await this.db.exec(`INSERT INTO demo_wallet_accounts(kind, user_id, business_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [
      kind,
      kind === 'USER' ? ownerId : null,
      kind === 'MERCHANT' ? ownerId : null,
    ]);
    const created = await find();
    if (!created) throw new Error(`demo wallet ${kind} account could not be created`);
    return created;
  }

  /** Locks account rows in stable id order (the one locking protocol of every ledger writer). */
  private async lockAccounts(ids: string[]): Promise<void> {
    await this.db.query(`SELECT id FROM demo_wallet_accounts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [[...new Set(ids)].sort()]);
  }

  private async balanceOf(accountId: string): Promise<number> {
    const r = await this.db.one<{ balance: number }>(
      `SELECT (COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE credit_account_id = $1), 0)
             - COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE debit_account_id = $1), 0))::bigint AS balance`,
      [accountId],
    );
    return Number(r.balance);
  }

  private async insertTransfer(t: {
    debitAccountId: string;
    creditAccountId: string;
    amountMinor: number;
    sourceKey: string;
    reason: string;
    paymentAttemptId?: string | null;
    refundId?: string | null;
    reversalOf?: string | null;
  }): Promise<Row> {
    return this.db.one(
      `INSERT INTO demo_wallet_transfers(debit_account_id, credit_account_id, amount_minor, payment_attempt_id, refund_id, reversal_of, source_key, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        t.debitAccountId,
        t.creditAccountId,
        t.amountMinor,
        t.paymentAttemptId ?? null,
        t.refundId ?? null,
        t.reversalOf ?? null,
        t.sourceKey,
        t.reason.slice(0, 500),
      ],
    );
  }

  private async walletDto(account: { id: string }): Promise<DemoWalletDto> {
    const rows = await this.db.query(
      `SELECT id, CASE WHEN credit_account_id = $1 THEN amount_minor ELSE -amount_minor END AS amount_minor, reason, created_at
         FROM demo_wallet_transfers WHERE credit_account_id = $1 OR debit_account_id = $1
        ORDER BY created_at DESC, id DESC LIMIT $2`,
      [account.id, DEMO_WALLET_HISTORY_LIMIT],
    );
    return {
      accountId: account.id,
      currency: 'AED',
      balanceMinor: await this.balanceOf(account.id),
      isSimulated: true,
      transactions: rows.map((r) => ({
        id: r.id,
        amountMinor: Number(r.amount_minor),
        reason: String(r.reason).slice(0, 500),
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  }
}
