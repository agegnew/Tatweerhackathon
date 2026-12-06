import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/**
 * Environment contract. Values are validated once at startup; contradictory production/demo
 * settings are rejected (BE-001, 10-REPOSITORY-STRUCTURE §9, 16-DEPLOYMENT).
 */
export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(['local', 'test', 'demo', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  /** HMAC pepper for opaque token/identifier hashing. >= 32 chars. */
  TOKEN_PEPPER: z.string().min(32),
  /** base64-encoded 32-byte AES-256-GCM key for encrypted columns (contacts, sensitive replays). */
  DATA_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be base64 of 32 bytes'),
  COOKIE_SECURE: bool.default(true),
  PUBLIC_APP_BASE_URL: z.string().url().default('http://localhost:3000'),
  PUBLIC_API_BASE_URL: z.string().url().default('http://localhost:4000'),
  CORS_ORIGINS: z.string().default(''),
  OTP_PROVIDER: z.enum(['dev-inbox', 'disabled']).default('dev-inbox'),
  PAYMENT_PROVIDER: z.enum(['simulator', 'disabled']).default('simulator'),
  PAYMENT_LIVE_MODE: bool.default(false),
  PAYMENT_SIMULATOR_WEBHOOK_SECRET: z.string().min(16).default('dev-simulator-webhook-secret-change-me'),
  MAP_PROVIDER: z.enum(['straight-line', 'mapbox']).default('straight-line'),
  MAPBOX_TOKEN: z.string().optional(),
  MEDIA_STORAGE: z.enum(['local']).default('local'),
  MEDIA_LOCAL_DIR: z.string().default('var/media'),
  DEMO_FEATURES_ENABLED: bool.default(false),
  RUN_OUTBOX_IN_API: bool.default(true),
  RUN_JOBS_IN_API: bool.default(true),
  CHECKOUT_QR_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  INVENTORY_HOLD_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  PAYMENT_HOLD_MAX_SECONDS: z.coerce.number().int().min(60).max(7200).default(1800),
  RECEIPT_CLAIM_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  RECENT_AUTH_SECONDS: z.coerce.number().int().min(60).max(86400).default(1800),
  USER_SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  GUEST_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type Env = z.infer<typeof EnvSchema>;

const DEV_DEFAULT_MARKERS = ['change-me', 'dev-only', 'local-dev'];

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const env = parsed.data;
  const problems: string[] = [];
  const productionLike = env.APP_ENV === 'production' || env.NODE_ENV === 'production';
  if (productionLike) {
    if (env.APP_ENV !== 'production') problems.push('NODE_ENV=production requires APP_ENV=production');
    if (env.OTP_PROVIDER === 'dev-inbox') problems.push('production refuses the dev-inbox OTP adapter');
    if (env.PAYMENT_PROVIDER === 'simulator') problems.push('production refuses the payment simulator');
    if (env.DEMO_FEATURES_ENABLED) problems.push('production refuses demo features');
    if (!env.COOKIE_SECURE) problems.push('production requires COOKIE_SECURE=true');
    for (const key of ['TOKEN_PEPPER', 'PAYMENT_SIMULATOR_WEBHOOK_SECRET'] as const) {
      if (DEV_DEFAULT_MARKERS.some((m) => env[key].includes(m))) problems.push(`${key} uses a development value`);
    }
  }
  if (!productionLike && (env.APP_ENV === 'staging' || env.APP_ENV === 'demo')) {
    // Shared, reachable deployments: development secrets would let anyone forge simulator webhooks or tokens.
    if (!env.COOKIE_SECURE) problems.push(`${env.APP_ENV} requires COOKIE_SECURE=true`);
    for (const key of ['TOKEN_PEPPER', 'PAYMENT_SIMULATOR_WEBHOOK_SECRET'] as const) {
      if (DEV_DEFAULT_MARKERS.some((m) => env[key].includes(m))) problems.push(`${key} uses a development value in ${env.APP_ENV}`);
    }
    if (env.APP_ENV === 'staging' && env.OTP_PROVIDER === 'dev-inbox') problems.push('staging refuses the dev-inbox OTP adapter');
  }
  if (env.PAYMENT_LIVE_MODE) {
    // D-003: live payment/wallet provider is OPEN-LIVE. No live adapter exists in this codebase.
    problems.push('PAYMENT_LIVE_MODE=true is not supported until decision D-003 selects a live provider');
  }
  if (env.MAP_PROVIDER === 'mapbox' && !env.MAPBOX_TOKEN) problems.push('MAP_PROVIDER=mapbox requires MAPBOX_TOKEN');
  if (problems.length) throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  return env;
}

/** Injectable typed configuration. */
export class AppConfig {
  constructor(readonly env: Env) {}

  get isProductionLike(): boolean {
    return this.env.APP_ENV === 'production' || this.env.APP_ENV === 'staging';
  }

  get demoEnabled(): boolean {
    return this.env.DEMO_FEATURES_ENABLED && this.env.APP_ENV !== 'production';
  }
}
