import type { INestApplication, LoggerService } from '@nestjs/common';
import request from 'supertest';
import { createApp } from '../../src/app.factory';
import { Db } from '../../src/core/database/db';
import {
  PausedPaymentProvider,
  PaymentProvider,
  PaymentProviderUnavailableError,
} from '../../src/core/integrations/payments/payment-provider';
import { DevInboxOtpProvider, OtpProvider } from '../../src/core/integrations/otp/otp-provider';
import { JobRegistry } from '../../src/core/jobs/job-registry';
import { JsonLogger, redactText } from '../../src/core/logging/json-logger';
import { OutboxRunner } from '../../src/core/messaging/outbox.runner';
import { buildReconciliationReport } from '../../src/core/ops/reconciliation-report';
import { TestClient } from '../support/client';
import { createTestApp, TestApp } from '../support/harness';
import { completeCashSale, createSaleSetup, newCustomer, openCheckoutFor } from '../support/factories/sale';

/**
 * BE-037 operations: readiness against missing dependencies and unapplied migrations, private metrics, structured
 * redacted logs (sampled during OTP sign-in and a QR sale — T-042/BE-036 leakage review), the external-effects
 * pause used for restore rehearsals, and the read-only reconciliation report (T-046).
 */
describe('BE-037 health, metrics, logs, effects pause and reconciliation', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  /** Boots a second application on the same database with extra environment (config is read at creation). */
  async function sidecar(env: Record<string, string>, logger: LoggerService | false = false): Promise<INestApplication> {
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try {
      const app = await createApp({ logger });
      await app.init();
      return app;
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }

  function asTestApp(app: INestApplication): TestApp {
    return { ...t, app, otp: app.get(OtpProvider) as DevInboxOtpProvider, client: () => new TestClient(app) };
  }

  describe('health probes', () => {
    it('live and ready answer without the /v1 prefix and reveal nothing', async () => {
      const live = await request(t.app.getHttpServer()).get('/health/live');
      expect(live.status).toBe(200);
      expect(live.body).toEqual({ status: 'ok' });
      const ready = await request(t.app.getHttpServer()).get('/health/ready');
      expect(ready.status).toBe(200);
      expect(ready.body).toEqual({ status: 'ok' });
      expect(ready.headers['cache-control']).toBe('no-store');
    });

    it('ready is 503 when PostgreSQL is unreachable while live stays 200', async () => {
      const db = t.app.get(Db);
      const spy = jest.spyOn(db, 'query').mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2'));
      try {
        const ready = await request(t.app.getHttpServer()).get('/health/ready');
        expect(ready.status).toBe(503);
        expect(ready.body.error.code).toBe('NOT_READY');
        expect(JSON.stringify(ready.body)).not.toMatch(/ECONNREFUSED|5432|hunter2|password/);
      } finally {
        spy.mockRestore();
      }
      expect((await request(t.app.getHttpServer()).get('/health/live')).status).toBe(200);
    });

    it('ready is 503 while a migration bundled with this release is not yet applied', async () => {
      const row = await t.db.one(`SELECT * FROM schema_migrations WHERE version = '0400'`);
      await t.db.exec(`DELETE FROM schema_migrations WHERE version = '0400'`);
      try {
        expect((await request(t.app.getHttpServer()).get('/health/ready')).status).toBe(503);
      } finally {
        await t.db.exec(`INSERT INTO schema_migrations(version, name, checksum, applied_at) VALUES ($1,$2,$3,$4)`, [
          row.version,
          row.name,
          row.checksum,
          row.applied_at,
        ]);
      }
      expect((await request(t.app.getHttpServer()).get('/health/ready')).status).toBe(200);
    });
  });

  describe('metrics', () => {
    it('is not exposed when no METRICS_TOKEN is configured', async () => {
      expect((await request(t.app.getHttpServer()).get('/internal/metrics')).status).toBe(404);
      expect((await request(t.app.getHttpServer()).get('/v1/internal/metrics')).status).toBe(404);
    });

    it('requires the bearer token and exposes route templates and operational gauges, never ids', async () => {
      const token = 'metrics-token-for-tests-0123456789';
      const app = await sidecar({ METRICS_TOKEN: token });
      try {
        const c = new TestClient(app);
        await c.login();
        await c.get('/v1/me');
        await c.get(`/v1/businesses/${crypto.randomUUID()}`);
        const server = app.getHttpServer();
        expect((await request(server).get('/internal/metrics')).status).toBe(401);
        expect((await request(server).get('/internal/metrics').set('Authorization', 'Bearer wrong-token-wrong-token-xx')).status).toBe(401);
        const res = await request(server).get('/internal/metrics').set('Authorization', `Bearer ${token}`);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/^text\/plain/);
        expect(res.text).toContain('liwa_http_requests_total{method="GET",route="/v1/me",status="2xx"} 1');
        expect(res.text).toContain('route="/v1/businesses/:businessId",status="4xx"');
        for (const gauge of [
          'liwa_outbox_pending',
          'liwa_outbox_oldest_pending_age_seconds',
          'liwa_outbox_dead_letter',
          'liwa_payment_attempts_unresolved',
          'liwa_reconciliation_cases_open',
          'liwa_privacy_requests_open',
        ]) {
          expect(res.text).toMatch(new RegExp(`^${gauge} \\d+$`, 'm'));
        }
        expect(res.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
      } finally {
        await app.close();
      }
    });
  });

  describe('structured logs', () => {
    it('masks secrets and contact data in free text but keeps resource ids', () => {
      const id = '3f2a1c4e-0b6d-4c5e-9a7f-1234567890ab';
      const masked = redactText(
        `order ${id} by +971501234567 visitor@example.test cookie=abc123 Bearer abcdefghijklmnop otp=482913 ${'k'.repeat(43)}`,
      );
      expect(masked).toContain(id);
      expect(masked).not.toMatch(/971501234567|visitor@example|abc123|abcdefghijklmnop|482913|kkkkkkkkkk/);
    });

    it('writes one JSON object per line with request ids, and no OTP, session, CSRF or QR secret during real flows', async () => {
      const lines: string[] = [];
      const app = await sidecar({}, new JsonLogger('debug', 'test', (l) => lines.push(l)));
      try {
        const t2 = asTestApp(app);
        // OTP sign-in through the dev inbox.
        const c = new TestClient(app);
        const { phone } = await c.login();
        const code = (app.get(OtpProvider) as DevInboxOtpProvider).latest(phone)!.code;
        const sessionToken = c.cookies.get('liwa_session')!;
        // A QR sale: open (QR secret issued), claim by a customer, cash handover.
        const s = await createSaleSetup(t2);
        const opened = await openCheckoutFor(t2, s);
        const buyer = await newCustomer(t2);
        const sale = await completeCashSale(t2, s, buyer);
        // An unhandled-looking failure path: unknown route.
        await c.get(`/v1/checkout-links/${opened.token}/not-a-route`);

        expect(lines.length).toBeGreaterThan(5);
        const entries = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
        for (const e of entries) {
          expect(e).toEqual(expect.objectContaining({ ts: expect.any(String), level: expect.any(String), env: 'test' }));
        }
        const http = entries.filter((e) => e.msg === 'http');
        expect(http.length).toBeGreaterThan(5);
        for (const e of http) {
          expect(e.requestId).toEqual(expect.any(String));
          expect(String(e.route)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
        }
        expect(http.map((e) => e.route)).toEqual(expect.arrayContaining(['/v1/auth/otp/verify', '/v1/checkout-links/:token/claim']));

        // Scan everything except correlation fields for secrets.
        const scanned = entries.map(({ ts: _ts, requestId: _r, userId: _u, ...rest }) => JSON.stringify(rest)).join('\n');
        expect(scanned).not.toMatch(new RegExp(`(^|[^0-9])${code}([^0-9]|$)`));
        expect(scanned).not.toContain(sessionToken);
        expect(scanned).not.toContain(c.csrfToken!);
        expect(scanned).not.toContain(opened.token);
        expect(scanned).not.toContain(sale.opened.token);
        expect(scanned).not.toContain(phone);
        expect(scanned).not.toContain(phone.slice(1));
      } finally {
        await app.close();
      }
    });
  });

  describe('external effects pause (restore / quarantine mode)', () => {
    it('starts no outbox dispatch or jobs and refuses new provider charges/refunds, while provider lookups still work', async () => {
      const app = await sidecar({ EXTERNAL_EFFECTS_ENABLED: 'false', RUN_OUTBOX_IN_API: 'true', RUN_JOBS_IN_API: 'true' });
      try {
        const runner = app.get(OutboxRunner) as unknown as { stopped: boolean; start(): void };
        runner.start();
        expect(runner.stopped).toBe(true);
        const jobs = app.get(JobRegistry) as unknown as { timers: unknown[]; startAll(): void };
        jobs.startAll();
        expect(jobs.timers).toHaveLength(0);

        const provider = app.get(PaymentProvider);
        expect(provider).toBeInstanceOf(PausedPaymentProvider);
        await expect(
          provider.createPayment({
            attemptId: crypto.randomUUID(),
            idempotencyKey: 'k',
            amountMinor: 100,
            currency: 'AED',
            method: 'PROVIDER_CARD',
            merchantAccount: 'm',
          } as never),
        ).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
        await expect(provider.createRefund({} as never)).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
        await expect(provider.inspectPayment('unknown-ref')).resolves.toMatchObject({ outcome: 'PENDING' });
        // Reads still work for the rehearsal checks (receipts, passports).
        expect((await request(app.getHttpServer()).get('/health/ready')).status).toBe(200);
      } finally {
        await app.close();
      }
    });
  });

  describe('reconciliation report', () => {
    it('passes on consistent sale data and flags a broken money invariant', async () => {
      const s = await createSaleSetup(t);
      const buyer = await newCustomer(t);
      const sale = await completeCashSale(t, s, buyer);
      await t.drainOutbox();
      const url = process.env.DATABASE_URL!;

      const good = await buildReconciliationReport(url);
      expect(good.ok).toBe(true);
      expect(good.totals.orders).toBeGreaterThanOrEqual(1);
      expect(good.checks.filter((c) => c.severity === 'invariant').every((c) => c.count === 0)).toBe(true);

      // (orders_check already makes total != merchandise + delivery + fee impossible; break the payment side instead.)
      await t.db.exec(`UPDATE order_payment_allocations SET amount_minor = amount_minor - 1 WHERE order_id = $1`, [sale.orderId]);
      try {
        const bad = await buildReconciliationReport(url);
        expect(bad.ok).toBe(false);
        const failing = bad.checks.filter((c) => c.count > 0 && c.severity === 'invariant').map((c) => c.name);
        expect(failing).toEqual(['order_payment_allocation']);
      } finally {
        await t.db.exec(`UPDATE order_payment_allocations SET amount_minor = amount_minor + 1 WHERE order_id = $1`, [sale.orderId]);
      }
      expect((await buildReconciliationReport(url)).ok).toBe(true);
    });
  });
});
