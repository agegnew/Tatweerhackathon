import { Body, Controller, Get, Header, HttpCode, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

const OtpRequest = z.strictObject({
  identifier: z.string().min(3).max(320),
  channel: z.enum(['PHONE', 'EMAIL']),
  purpose: z.enum(['LOGIN', 'LINK_IDENTITY', 'STEP_UP']),
});
const OtpVerify = z.strictObject({
  challengeId: z.uuid(),
  code: z.string().min(4).max(12),
  termsVersion: z.string().min(1).max(100).optional(),
  locale: z.enum(['en', 'ar']).optional(),
});

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
  ) {}

  @Get('csrf')
  @Header('Cache-Control', 'no-store')
  async getCsrf(@CurrentActor() actor: Actor, @Res({ passthrough: true }) res: Response) {
    return ok(await this.auth.csrf(actor, res));
  }

  @Post('otp/request')
  @HttpCode(202)
  async requestOtp(@CurrentActor() actor: Actor, @Body(new ZodPipe(OtpRequest)) body: z.infer<typeof OtpRequest>) {
    return ok(await this.auth.requestOtp(actor, body));
  }

  @Post('otp/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async verifyOtp(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Body(new ZodPipe(OtpVerify)) body: z.infer<typeof OtpVerify>,
  ) {
    const userId = await this.auth.verifyOtp(actor, res, body);
    return ok(await this.users.getDto(userId, actor));
  }

  @Post('logout')
  @HttpCode(200)
  @RequireUser()
  async logout(@CurrentActor() actor: Actor, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(actor, res);
    return ok({ accepted: true as const });
  }
}
