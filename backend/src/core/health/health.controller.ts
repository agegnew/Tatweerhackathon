import { Controller, Get, Header, Headers, HttpCode, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AppConfig } from '../config/app-config';
import { Db } from '../database/db';
import { readMigrations } from '../database/migrator';
import { DomainError, Errors } from '../http/errors';
import { MetricsService } from '../observability/metrics.service';
import { CryptoService } from '../security/crypto.service';

/**
 * Operational probes outside the versioned product API; responses reveal no configuration, versions or secrets.
 * live  = the process answers (orchestrators restart it otherwise).
 * ready = PostgreSQL answers AND every migration bundled with this release is applied; during a migration job or
 *         a database outage new traffic is refused (503 NOT_READY) while liveness stays healthy.
 */
@Controller('health')
export class HealthController {
  /** Migration versions shipped with this build, read once at startup. */
  private readonly bundled = readMigrations().map((m) => m.version);

  constructor(private readonly db: Db) {}

  @Get('live')
  @Header('Cache-Control', 'no-store')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async ready() {
    let applied: Set<string>;
    try {
      applied = new Set((await this.db.query<{ version: string }>('SELECT version FROM schema_migrations')).map((r) => r.version));
    } catch {
      throw Errors.unavailable('NOT_READY', 'Service is not ready');
    }
    // A newer schema than this build (rollback inside an expand/contract window) is still compatible; a missing one is not.
    if (this.bundled.some((v) => !applied.has(v))) throw Errors.unavailable('NOT_READY', 'Service is not ready');
    return { status: 'ok' };
  }
}

/**
 * GET /internal/metrics (Prometheus text). Private: 404 unless METRICS_TOKEN is configured, 401 without the bearer
 * token, and the reverse proxy never routes /internal/* from the public internet.
 */
@Controller('internal')
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
  ) {}

  @Get('metrics')
  @Header('Cache-Control', 'no-store')
  async scrape(@Headers('authorization') authorization: string | undefined, @Res({ passthrough: true }) res: Response) {
    const expected = this.config.env.METRICS_TOKEN;
    if (!expected) throw Errors.notFound();
    const given = authorization?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
    if (!this.crypto.safeEqual(given, expected)) {
      throw new DomainError(401, 'UNAUTHORIZED', 'Metrics token required');
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return this.metrics.render();
  }
}
