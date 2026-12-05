import '../../src/core/database/pg-types';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../../src/app.factory';
import { Db } from '../../src/core/database/db';
import { DevInboxOtpProvider, OtpProvider } from '../../src/core/integrations/otp/otp-provider';
import { JobRegistry } from '../../src/core/jobs/job-registry';
import { OutboxDispatcher } from '../../src/core/messaging/outbox.dispatcher';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { TestClient } from './client';
import { createTestDatabase, dropTestDatabase, urlFor } from './test-db';

export interface TestApp {
  app: INestApplication;
  db: Db;
  dbName: string;
  otp: DevInboxOtpProvider;
  outbox: OutboxDispatcher;
  jobs: JobRegistry;
  /** New browser-like client with its own cookies. */
  client(): TestClient;
  /** Deliver all pending outbox events synchronously (deterministic eventual consistency). */
  drainOutbox(): Promise<number>;
  close(): Promise<void>;
}

/**
 * Boots the real Nest application against a fresh database cloned from the migrated template.
 * One database per test file, so files run in parallel without sharing state.
 * Usage:
 *   let t: TestApp; beforeAll(async () => { t = await createTestApp(); }); afterAll(() => t.close());
 */
export async function createTestApp(): Promise<TestApp> {
  const dbName = await createTestDatabase();
  process.env.DATABASE_URL = urlFor(dbName);
  const app = await createApp({ logger: false });
  await app.init();
  app.get(RateLimiter).reset();
  const outbox = app.get(OutboxDispatcher);
  return {
    app,
    db: app.get(Db),
    dbName,
    otp: app.get(OtpProvider) as DevInboxOtpProvider,
    outbox,
    jobs: app.get(JobRegistry),
    client: () => new TestClient(app),
    drainOutbox: () => outbox.drainAll(),
    close: async () => {
      await app.close();
      await dropTestDatabase(dbName);
    },
  };
}
