import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { AppConfig } from '../../config/app-config';
import { Errors } from '../../http/errors';
import { ZodPipe } from '../../http/zod.pipe';
import { DevInboxOtpProvider, OtpProvider } from './otp-provider';

const Query$ = z.strictObject({ destination: z.string().trim().min(3).max(320) });

/**
 * Local/demo-only window into the development OTP inbox so a person running the API (or the frontend in
 * development) can complete passwordless login without SMS/email. Not part of the public contract.
 * Returns 404 unless OTP_PROVIDER=dev-inbox, DEMO_FEATURES_ENABLED=true and APP_ENV is not staging/production
 * (parseEnv already refuses dev-inbox in production). The destination is matched after the same normalization
 * the auth feature applies: E.164 phone (UAE 05XXXXXXXX accepted) or lower-cased email.
 */
@Controller('dev/otp-inbox')
export class DevOtpInboxController {
  constructor(
    private readonly otp: OtpProvider,
    private readonly config: AppConfig,
  ) {}

  @Get('latest')
  latest(@Query(new ZodPipe(Query$)) q: z.infer<typeof Query$>) {
    if (!(this.otp instanceof DevInboxOtpProvider) || !this.config.demoEnabled || this.config.isProductionLike) {
      throw Errors.notFound();
    }
    const destination = q.destination.includes('@') ? q.destination.toLowerCase() : normalizePhone(q.destination);
    const d = this.otp.latest(destination);
    if (!d || d.expiresAt.getTime() < Date.now()) throw Errors.notFound();
    return { data: { destination: d.destination, purpose: d.purpose, code: d.code, expiresAt: d.expiresAt.toISOString() } };
  }
}

/** Mirrors features/auth/identifier.ts phone normalization (core must not import features). */
function normalizePhone(raw: string): string {
  let digits = raw.replace(/[\s\-().]/g, '');
  if (/^00\d+$/.test(digits)) digits = `+${digits.slice(2)}`;
  if (/^05\d{8}$/.test(digits)) digits = `+971${digits.slice(1)}`;
  return digits;
}
