import { Module } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AuditModule } from './audit/audit.module';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { HttpExceptionFilter } from './http/http-exception.filter';
import { IdempotencyInterceptor } from './http/idempotency';
import { IntegrationsModule } from './integrations/integrations.module';
import { JobsModule } from './jobs/jobs.module';
import { MessagingModule } from './messaging/messaging.module';
import { ObservabilityModule } from './observability/observability.module';
import { PrivacyModule } from './privacy/privacy.module';
import { SecurityModule } from './security/security.module';

/** Cross-cutting infrastructure only — no feature policy lives here. */
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    ObservabilityModule,
    SecurityModule,
    AuditModule,
    MessagingModule,
    JobsModule,
    PrivacyModule,
    IntegrationsModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class CoreModule {}
