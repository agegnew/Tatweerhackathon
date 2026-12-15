import { parseEnv } from '../../core/config/app-config';
import { guideLimits } from './guide.service';

const env = (extra: Record<string, string> = {}) =>
  parseEnv({
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    TOKEN_PEPPER: 'a-strong-random-pepper-value-of-sufficient-length-0001',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    APP_ENV: 'local',
    COOKIE_SECURE: 'false',
    ...extra,
  });

describe('guideLimits', () => {
  it('keeps the documented defaults: per session 8/min and 60/h, per IP 30/min and 300/h', () => {
    expect(guideLimits(env())).toEqual({
      perSession: [
        { limit: 8, windowSeconds: 60 },
        { limit: 60, windowSeconds: 3600 },
      ],
      perIp: [
        { limit: 30, windowSeconds: 60 },
        { limit: 300, windowSeconds: 3600 },
      ],
    });
  });

  it('reads raised per-IP limits for a venue where everyone shares one network', () => {
    const limits = guideLimits(env({ RATE_LIMIT_AI_GUIDE_PER_IP_MINUTE: '120', RATE_LIMIT_AI_GUIDE_PER_IP_HOUR: '1500' }));
    expect(limits.perIp).toEqual([
      { limit: 120, windowSeconds: 60 },
      { limit: 1500, windowSeconds: 3600 },
    ]);
    expect(limits.perSession[0].limit).toBe(8);
  });
});
