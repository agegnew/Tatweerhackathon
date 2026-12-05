import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CryptoService } from './crypto.service';
import { RateLimiter } from './rate-limiter.service';
import { SecurityGuard } from './security.guard';
import { SessionService } from './session.service';

@Global()
@Module({
  providers: [CryptoService, SessionService, RateLimiter, { provide: APP_GUARD, useClass: SecurityGuard }],
  exports: [CryptoService, SessionService, RateLimiter],
})
export class SecurityModule {}
