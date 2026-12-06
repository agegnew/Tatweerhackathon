import { Module } from '@nestjs/common';
import { DemoWalletController } from './demo-wallet.controller';
import { DemoWalletPrivacyContributor } from './demo-wallet.privacy';
import { DemoWalletService } from './demo-wallet.service';

/**
 * BE-033 AirPay demo wallet: simulated balances and the balanced, immutable transfer ledger. Owns
 * `demo_wallet_accounts` and `demo_wallet_transfers`. Depends on core only, so airpay (method availability),
 * payments (DEMO_WALLET attempts) and refunds (wallet reversals) import it without cycles.
 * Exports DemoWalletService (available, isWalletAttempt, payMerchant, refundToPayer).
 */
@Module({
  controllers: [DemoWalletController],
  providers: [DemoWalletService, DemoWalletPrivacyContributor],
  exports: [DemoWalletService],
})
export class DemoWalletModule {}
