import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../core/database/db';
import { PersonalDataContributor, PersonalDataRegistry, PrivacyCounts } from '../../core/privacy/personal-data.registry';

/**
 * BE-036 share of the demo wallet (BE-033). Wallet transfers are simulated transaction records, retained like orders
 * and payments under the resolved retention policy (D-011) and kept linked to the anonymized account; they hold no
 * contact data. The export lists the user's own wallet: balance and every transfer from the wallet owner's view.
 */
@Injectable()
export class DemoWalletPrivacyContributor implements PersonalDataContributor, OnModuleInit {
  readonly name = 'demoWallet';

  constructor(
    private readonly db: Db,
    private readonly registry: PersonalDataRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async export(userId: string) {
    const account = await this.db.maybeOne(`SELECT id, currency, created_at FROM demo_wallet_accounts WHERE kind = 'USER' AND user_id = $1`, [userId]);
    if (!account) return undefined;
    const rows = await this.db.query(
      `SELECT t.id, t.amount_minor, t.reason, t.created_at, t.payment_attempt_id, t.refund_id, t.reversal_of,
              (t.credit_account_id = $1) AS incoming, d.kind AS debit_kind
         FROM demo_wallet_transfers t JOIN demo_wallet_accounts d ON d.id = t.debit_account_id
        WHERE t.credit_account_id = $1 OR t.debit_account_id = $1
        ORDER BY t.created_at DESC, t.id DESC LIMIT 5000`,
      [account.id],
    );
    const { balance } = await this.db.one<{ balance: number }>(
      `SELECT (COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE credit_account_id = $1), 0)
             - COALESCE((SELECT sum(amount_minor) FROM demo_wallet_transfers WHERE debit_account_id = $1), 0))::bigint AS balance`,
      [account.id],
    );
    return {
      accountId: account.id,
      currency: account.currency,
      isSimulated: true,
      openedAt: new Date(account.created_at).toISOString(),
      balanceMinor: Number(balance),
      transactions: rows.map((r) => ({
        id: r.id,
        kind: r.refund_id ? 'REFUND' : r.debit_kind === 'DEMO_ISSUER' ? 'DEMO_CREDIT' : 'PAYMENT',
        amountMinor: r.incoming ? Number(r.amount_minor) : -Number(r.amount_minor),
        reason: r.reason,
        paymentAttemptId: r.payment_attempt_id ?? undefined,
        refundId: r.refund_id ?? undefined,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  }

  /** Transfers are retained transaction records; nothing personal is stored on them to destroy. */
  async erase(userId: string): Promise<PrivacyCounts> {
    const { n } = await this.db.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM demo_wallet_transfers t JOIN demo_wallet_accounts a ON a.id IN (t.debit_account_id, t.credit_account_id)
        WHERE a.kind = 'USER' AND a.user_id = $1`,
      [userId],
    );
    return { walletTransfersRetained: n };
  }
}
