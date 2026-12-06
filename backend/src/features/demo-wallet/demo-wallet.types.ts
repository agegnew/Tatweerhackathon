/** `payment_attempts.provider` of attempts paid from the demo wallet (BE-033). Never a real provider. */
export const DEMO_WALLET_PROVIDER = 'demo-wallet';

/**
 * Per-user ceiling of demo units held in a wallet (AED 5,000). Credits that would exceed it are refused, so demo
 * minting stays bounded; spending frees room again. One credit is at most AED 1,000 (contract: amountMinor ≤ 100000).
 */
export const DEMO_WALLET_MAX_BALANCE_MINOR = 500_000;

/** Latest transfers returned by getDemoWallet (newest first). The full history is in the personal-data export. */
export const DEMO_WALLET_HISTORY_LIMIT = 50;

export const DEMO_CREDIT_REASON = 'Demo test funds added (simulated; not real money)';

export interface DemoWalletTransactionDto {
  id: string;
  /** Signed from the wallet owner's view: credits positive, payments negative. */
  amountMinor: number;
  reason: string;
  createdAt: string;
}

/** OpenAPI DemoWallet. */
export interface DemoWalletDto {
  accountId: string;
  currency: 'AED';
  balanceMinor: number;
  isSimulated: true;
  transactions: DemoWalletTransactionDto[];
}
