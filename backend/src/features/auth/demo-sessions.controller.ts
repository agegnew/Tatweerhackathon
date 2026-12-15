import { Body, Controller, Header, HttpCode, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { UsersService } from '../users/users.service';
import { AuthService, DEMO_ACCOUNTS } from './auth.service';

const DemoSessionBody = z.strictObject({ account: z.enum(DEMO_ACCOUNTS) });

/**
 * Local/demo-only one-tap sign-in for the demo fixture accounts (`<account>@example.invalid`), so judges and testers
 * skip the OTP step. Same body and cookie as POST /v1/auth/otp/verify. 404 unless the dev OTP inbox would answer
 * (OTP_PROVIDER=dev-inbox, DEMO_FEATURES_ENABLED=true, APP_ENV not staging/production). Not in the public contract.
 */
@Controller('dev/demo-sessions')
export class DemoSessionsController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async create(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodPipe(DemoSessionBody)) body: z.infer<typeof DemoSessionBody>,
  ) {
    const userId = await this.auth.demoSession(actor, res, body.account);
    return ok(await this.users.getDto(userId, actor));
  }
}
