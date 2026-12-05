import os from 'node:os';
import path from 'node:path';

// Runs in every Jest worker before test files load. Test-only values; never valid outside tests.
process.env.NODE_ENV = 'test';
process.env.APP_ENV = 'test';
process.env.TOKEN_PEPPER ??= 'test-token-pepper-0123456789-abcdefghijklmnop';
process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
process.env.COOKIE_SECURE = 'false';
process.env.OTP_PROVIDER = 'dev-inbox';
process.env.PAYMENT_PROVIDER = 'simulator';
process.env.PAYMENT_SIMULATOR_WEBHOOK_SECRET ??= 'test-simulator-webhook-secret';
process.env.DEMO_FEATURES_ENABLED = 'true';
process.env.RUN_OUTBOX_IN_API = 'false';
process.env.RUN_JOBS_IN_API = 'false';
process.env.MAP_PROVIDER = 'straight-line';
process.env.MEDIA_LOCAL_DIR ??= path.join(os.tmpdir(), 'liwa-test-media');
process.env.TEST_ADMIN_DATABASE_URL ??= 'postgres://liwa:liwa_dev_password@127.0.0.1:5544/postgres';
process.env.DATABASE_POOL_MAX = '4';
