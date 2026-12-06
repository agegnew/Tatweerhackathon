import { Body, Controller, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Idempotent } from '../../core/http/idempotency';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { DemoWalletService } from './demo-wallet.service';

const CreditInput = z.strictObject({ amountMinor: z.number().int().min(1).max(100_000) });

/**
 * Demo wallet (BE-033; contract operations getDemoWallet / addDemoCredit, "self + demo environment"). Clearly
 * simulated units only. Hidden (404) unless DEMO_FEATURES_ENABLED and a non-production-like APP_ENV.
 */
@Controller('me/demo-wallet')
@RequireUser()
export class DemoWalletController {
  constructor(private readonly wallet: DemoWalletService) {}

  /** getDemoWallet — own simulated balance and latest transfers. */
  @Get()
  async getDemoWallet(@CurrentActor() actor: Actor) {
    return ok(await this.wallet.getWallet(actor));
  }

  /** addDemoCredit — synthetic funds from the demo issuer; no real top-up exists. Idempotency-Key required. */
  @Post('credits')
  @HttpCode(201)
  @Idempotent('addDemoCredit')
  async addDemoCredit(
    @CurrentActor() actor: Actor,
    @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodPipe(CreditInput)) body: z.infer<typeof CreditInput>,
  ) {
    return ok(await this.wallet.addCredit(actor, key, body.amountMinor));
  }
}
