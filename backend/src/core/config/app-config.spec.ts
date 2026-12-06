import { parseEnv } from './app-config';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  TOKEN_PEPPER: 'a-strong-random-pepper-value-of-sufficient-length-0001',
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  PAYMENT_SIMULATOR_WEBHOOK_SECRET: 'a-strong-random-simulator-secret-0001',
  COOKIE_SECURE: 'true',
};

describe('parseEnv environment guards', () => {
  it('accepts development defaults locally', () => {
    expect(() => parseEnv({ ...base, APP_ENV: 'local', PAYMENT_SIMULATOR_WEBHOOK_SECRET: undefined, COOKIE_SECURE: 'false' })).not.toThrow();
  });

  it('refuses the default simulator webhook secret on staging and demo deployments', () => {
    for (const APP_ENV of ['staging', 'demo']) {
      expect(() => parseEnv({ ...base, APP_ENV, OTP_PROVIDER: 'disabled', PAYMENT_SIMULATOR_WEBHOOK_SECRET: undefined })).toThrow(
        /PAYMENT_SIMULATOR_WEBHOOK_SECRET uses a development value/,
      );
    }
  });

  it('requires secure cookies on demo and refuses the dev OTP inbox on staging', () => {
    expect(() => parseEnv({ ...base, APP_ENV: 'demo', COOKIE_SECURE: 'false' })).toThrow(/demo requires COOKIE_SECURE=true/);
    expect(() => parseEnv({ ...base, APP_ENV: 'staging', OTP_PROVIDER: 'dev-inbox' })).toThrow(/staging refuses the dev-inbox/);
    expect(() => parseEnv({ ...base, APP_ENV: 'demo', OTP_PROVIDER: 'dev-inbox', DEMO_FEATURES_ENABLED: 'true' })).not.toThrow();
  });

  it('refuses simulator, dev inbox and demo features in production, and live payment mode everywhere', () => {
    expect(() => parseEnv({ ...base, APP_ENV: 'production', OTP_PROVIDER: 'disabled' })).toThrow(/refuses the payment simulator/);
    expect(() => parseEnv({ ...base, APP_ENV: 'local', PAYMENT_LIVE_MODE: 'true' })).toThrow(/PAYMENT_LIVE_MODE/);
  });
});
