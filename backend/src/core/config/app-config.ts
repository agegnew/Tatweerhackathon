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
  /**
   * Express proxy trust (16-DEPLOYMENT §2): `loopback` (local), a hop count (`1` = one reverse proxy in front) or a
   * comma-separated list of proxy subnets. Never `true`: arbitrary X-Forwarded-For values must not choose the client IP.
   */
  TRUST_PROXY: z
    .string()
    .regex(/^(loopback|\d{1,2}|[0-9a-fA-F.:/]+(,[0-9a-fA-F.:/]+)*)$/, 'loopback, a hop count or proxy subnets')
    .default('loopback'),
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
  /** `json` = one structured, redacted JSON object per line (deployments); `pretty` = Nest console format (local). */
  LOG_FORMAT: z.enum(['json', 'pretty']).default('pretty'),
  /** Bearer token for GET /internal/metrics. Unset = the endpoint answers 404 (BE-037). */
  METRICS_TOKEN: z.string().min(24).optional(),
  /**
   * false = a restored or quarantined environment: no outbox dispatch, no background jobs and no new provider
   * payment attempts until reconciliation is checked (16-DEPLOYMENT §7, BE-037). Reads still work.
   */
  EXTERNAL_EFFECTS_ENABLED: bool.default(true),
  // BE-036 retention and privacy schedules. ENGINEERING PLACEHOLDERS, not legal retention periods: D-011 is OPEN-LIVE.
  /** Hours between a deletion request (account restricted at once) and anonymization. */
  PRIVACY_DELETION_GRACE_HOURS: z.coerce.number().int().min(0).max(720).default(0),
  /** How long a generated personal-data export stays downloadable before it is destroyed. */
  PRIVACY_EXPORT_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  /** OTP challenges (encrypted destination) are deleted this many days after they expire. */
  RETENTION_OTP_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  /** Expired HTTP idempotency replay records are deleted this many days after expiry (domain uniqueness is separate). */
  RETENTION_IDEMPOTENCY_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  /** Delivery address/contact of finished remote orders is destroyed this many days after the order ended. */
  RETENTION_DELIVERY_CONTACT_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  /**
   * BE-040 optional listing/translation drafts. `disabled` until the provider's usage cost and terms are approved
   * for live activation. `anthropic` reads ANTHROPIC_API_KEY (or an `ant auth login` profile) from the environment.
   */
  AI_DRAFT_PROVIDER: z.enum(['disabled', 'anthropic']).default('disabled'),
  AI_DRAFT_MODEL: z.string().min(1).max(100).default('claude-opus-5-5'),
  /** Upper bound per provider call; the request holds one DB connection meanwhile (idempotency transaction). */
  AI_DRAFT_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(30).default(30),
  /**
   * Liwa Guide (AI chat guide and AI route assistant). `disabled` answers 503 AI_GUIDE_UNAVAILABLE; `anthropic` reads
   * ANTHROPIC_API_KEY (or an `ant auth login` profile). Effort trades answer depth for latency and cost.
   */
  /** Fish Audio text-to-speech for spoken guide replies and order calls. Empty key = voice off (no other voice is used). */
  FISH_AUDIO_API_KEY: z.string().default(''),
  FISH_AUDIO_MODEL: z.string().min(1).max(100).default('s2.1-pro-free'),
  /** Fish Audio reference voices: one per language. */
  FISH_AUDIO_VOICE_EN: z.string().min(1).max(100).default('933563129e564b19a115bedd57b7406a'),
  FISH_AUDIO_VOICE_AR: z.string().min(1).max(100).default('44e838fce9994911b881c18d9eede34c'),
  /** Twilio Voice for merchant "new order" calls. All three empty = calls off. */
  TWILIO_ACCOUNT_SID: z.string().default(''),
  TWILIO_AUTH_TOKEN: z.string().default(''),
  TWILIO_FROM_NUMBER: z.string().default(''),
  /**
   * Twilio's new trial accounts fetch custom TwiML through their own proxy (User-Agent TwilioProxy), which sends no
   * X-Twilio-Signature. When true, a call webhook WITHOUT the header is accepted on its one-time 256-bit token alone;
   * a header that is present must still be valid. Keep false on a paid account.
   */
  TWILIO_TRIAL_UNSIGNED_WEBHOOKS: bool.default(false),
  /** Spoken replies per client IP per hour; 0 turns server voice off. */
  VOICE_SPEECH_PER_IP_PER_HOUR: z.coerce.number().int().min(0).max(100_000).default(300),
  AI_GUIDE_PROVIDER: z.enum(['disabled', 'anthropic']).default('disabled'),
  AI_GUIDE_MODEL: z.string().min(1).max(100).default('claude-opus-5-5'),
  AI_GUIDE_EFFORT: z.enum(['low', 'medium', 'high']).default('low'),
  /**
   * Optional model for questions asked by voice (Talk to Liwa); empty = AI_GUIDE_MODEL. Tried 18 Dec 2026: Haiku 5.5
   * was not reliably faster through the tool loop and garbled spoken times (a French word in an Arabic answer).
   */
  AI_GUIDE_VOICE_MODEL: z.string().max(100).default(''),
  /** Upper bound per model call (a guide answer takes up to 5 calls). No DB connection is held meanwhile. */
  AI_GUIDE_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(120).default(45),
  /** Guide requests per API process per 24 hours (cost control); 0 turns the guide off. */
  AI_GUIDE_DAILY_LIMIT: z.coerce.number().int().min(0).max(1_000_000).default(2000),
  /**
   * Abuse limits that count per client IP or per session (fixed windows, in-process). Defaults suit the open internet;
   * raise them for a venue where every judge or tester shares one NAT address. They are never business authorization.
   */
  /** Sign-in code requests per identifier (phone or email) per 15 minutes. */
  RATE_LIMIT_OTP_REQUEST_PER_IDENTIFIER: z.coerce.number().int().min(1).max(1_000_000).default(5),
  /** Sign-in code requests per IP per 15 minutes. */
  RATE_LIMIT_OTP_REQUEST_PER_IP: z.coerce.number().int().min(1).max(1_000_000).default(30),
  /** Sign-in code checks per IP per 15 minutes. */
  RATE_LIMIT_OTP_VERIFY_PER_IP: z.coerce.number().int().min(1).max(1_000_000).default(60),
  /** New guest sessions (GET /auth/csrf without a session) per IP per hour. */
  RATE_LIMIT_GUEST_SESSION_PER_IP: z.coerce.number().int().min(1).max(1_000_000).default(120),
  /** Liwa Guide requests per session (signed-in or guest) per minute and per hour. */
  RATE_LIMIT_AI_GUIDE_PER_SESSION_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(8),
  RATE_LIMIT_AI_GUIDE_PER_SESSION_HOUR: z.coerce.number().int().min(1).max(1_000_000).default(60),
  /** Liwa Guide requests per IP per minute and per hour. */
  RATE_LIMIT_AI_GUIDE_PER_IP_MINUTE: z.coerce.number().int().min(1).max(1_000_000).default(30),
  RATE_LIMIT_AI_GUIDE_PER_IP_HOUR: z.coerce.number().int().min(1).max(1_000_000).default(300),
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
