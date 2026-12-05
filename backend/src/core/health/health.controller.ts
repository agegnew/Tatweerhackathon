import { Controller, Get, Header, HttpCode } from '@nestjs/common';
import { Db } from '../database/db';
import { Errors } from '../http/errors';

/** Operational probes outside the versioned product API; responses reveal no configuration or secrets. */
@Controller('health')
export class HealthController {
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
    try {
      await this.db.query('SELECT 1 FROM schema_migrations LIMIT 1');
    } catch {
      throw Errors.unavailable('NOT_READY', 'Service is not ready');
    }
    return { status: 'ok' };
  }
}
