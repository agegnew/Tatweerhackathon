import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loggerFor } from './app.factory';
import { AppModule } from './app.module';
import { JobRegistry } from './core/jobs/job-registry';
import { OutboxRunner } from './core/messaging/outbox.runner';
import { loadDotEnv } from './scripts/load-env';

/** Worker process from the same codebase: outbox dispatch and periodic jobs, no HTTP listener. */
async function bootstrap() {
  loadDotEnv();
  process.env.LIWA_PROCESS = 'worker';
  const app = await NestFactory.createApplicationContext(AppModule, { logger: loggerFor(process.env) });
  app.enableShutdownHooks();
  app.get(OutboxRunner).start(500);
  app.get(JobRegistry).startAll();
  new Logger('Worker').log(`Liwa worker started (jobs: ${app.get(JobRegistry).names().join(', ') || 'none'})`);
}

void bootstrap();
