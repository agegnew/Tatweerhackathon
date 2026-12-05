import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { AppConfig } from './core/config/app-config';
import { loadDotEnv } from './scripts/load-env';

async function bootstrap() {
  loadDotEnv();
  process.env.LIWA_PROCESS = 'api';
  const app = await createApp();
  const config = app.get(AppConfig);
  await app.listen(config.env.PORT);
  new Logger('Bootstrap').log(`Liwa API listening on :${config.env.PORT} (${config.env.APP_ENV})`);
}

void bootstrap();
